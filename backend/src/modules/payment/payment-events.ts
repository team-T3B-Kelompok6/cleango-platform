import type { PaymentStatus } from './payment-status.js';
import type { RowDataPacket, ResultSetHeader } from 'mysql2';
import type { PaymentMethod } from './payment-gateway.js';
import { AppError } from '../../lib/AppError.js';
import { readSession as readMidtransSession } from './midtrans.js';
import { pool } from '../../lib/db.js';
import type { CustomerNotificationEvent } from '../notifications/notification.model.js';
import { notifyCustomerNotification } from '../../lib/firebase-push.js';
import type { PoolConnection } from 'mysql2/promise';
import {
  insertPaymentAcceptedNotification,
  insertPaymentExpiredNotification,
} from '../notifications/notification.model.js';
import { canTransitionPayment, PaymentTransitionError } from './payment-status.js';

export type WebhookResult =
  | { ok: true; status: PaymentStatus }
  | { ok: false; reason: 'NOT_FOUND' | 'AMOUNT_MISMATCH' };

export type Session = RowDataPacket & {
  id: number;
  booking_id: number;
  reference_id: string;
  session_id: string | null;
  method: Exclude<PaymentMethod, 'cash'>;
  amount: number;
  checkout_url: string | null;
  expires_at: Date | string | null;
  status: 'creating' | 'active' | 'completed' | 'expired' | 'canceled' | 'unknown';
};

export type MidtransSessionEvent = {
  sessionId: string;
  referenceId: string;
  status: 'paid' | 'expired';
  amount: number;
};

export const isMidtransReference = (referenceId: string): boolean => referenceId.startsWith('mid-');

export const CLOSED_BOOKING_STATUSES = ['cancelled', 'completed'];

export const conflict = () => new AppError(409, 'Sesi pembayaran sebelumnya belum dapat dipastikan. Tekan Cek Status Pembayaran; jika tetap gagal, hubungi admin. Tagihan baru diblokir untuk mencegah pembayaran ganda.', 'PAYMENT_SESSION_CONFLICT');

export const validAmount = (value: number): boolean => Number.isSafeInteger(value) && value > 0;

const sameAmount = (left: number, right: number): boolean =>
  validAmount(left) && validAmount(right) && left === right;

export function matchesRemote(session: Session, remote: Awaited<ReturnType<typeof readMidtransSession>>): boolean {
  return remote.sessionId === session.session_id && remote.referenceId === session.reference_id &&
    remote.currency === 'IDR' && remote.sessionType === 'PAY' && sameAmount(Number(session.amount), remote.amount);
}

/** Authenticate webhook first. Remote read verifies identity/amount, even before response binding. */
export async function applyMidtransSessionEvent(event: MidtransSessionEvent): Promise<WebhookResult> {
  if (!isMidtransReference(event.referenceId)) return { ok: false, reason: 'NOT_FOUND' };
  const [found] = await pool.execute<Session[]>('SELECT * FROM payment_sessions WHERE reference_id = ?', [event.referenceId]);
  const known = found[0];
  if (!known || known.reference_id !== event.referenceId || !isMidtransReference(known.reference_id) ||
      (known.session_id && known.session_id !== event.sessionId) ||
      event.sessionId !== event.referenceId) return { ok: false, reason: 'NOT_FOUND' };
  const remote = await readMidtransSession(event.sessionId);
  if (!matchesRemote({ ...known, session_id: event.sessionId } as Session, remote)) return { ok: false, reason: 'AMOUNT_MISMATCH' };
  if (!sameAmount(event.amount, remote.amount)) return { ok: false, reason: 'AMOUNT_MISMATCH' };
  const paid = remote.status === 'COMPLETED';
  if (!paid && (event.status === 'paid' || !['EXPIRED', 'CANCELED'].includes(remote.status))) throw conflict();
  const connection = await pool.getConnection();
  let notification: CustomerNotificationEvent | undefined;
  let committed = false;
  try {
    await connection.beginTransaction();
    const [bookings] = await connection.execute<RowDataPacket[]>(
      'SELECT id, customer_id AS customerId, booking_code AS code, status FROM bookings WHERE id = ? FOR UPDATE', [known.booking_id],
    );
    const booking = bookings[0];
    const [sessions] = await connection.execute<Session[]>(
      'SELECT * FROM payment_sessions WHERE id = ? FOR UPDATE', [known.id],
    );
    const session = sessions[0];
    const [payments] = await connection.execute<RowDataPacket[]>(
      'SELECT * FROM payments WHERE booking_id = ? FOR UPDATE', [known.booking_id],
    );
    const payment = payments[0];
    if (!booking || !session || session.reference_id !== event.referenceId ||
        (session.session_id && session.session_id !== event.sessionId)) {
      await connection.rollback(); return { ok: false, reason: 'NOT_FOUND' };
    }
    if (!sameAmount(Number(session.amount), remote.amount)) {
      await connection.rollback(); return { ok: false, reason: 'AMOUNT_MISMATCH' };
    }
    // Never settle cash or another session's payment, including a newer retry.
    if (!payment || payment.method === 'cash' || payment.gateway_reference !== session.reference_id) throw conflict();
    if (payment.status === 'refunded') {
      await connection.commit(); return { ok: true, status: 'refunded' };
    }
    if (payment.status === 'paid' || session.status === 'completed') {
      await connection.commit(); return { ok: true, status: 'paid' };
    }
    if (!paid && ['expired', 'canceled'].includes(session.status)) {
      await connection.commit(); return { ok: true, status: payment.status as PaymentStatus };
    }
    await connection.execute(
      'UPDATE payment_sessions SET session_id = COALESCE(session_id, ?), status = ? WHERE id = ?',
      [event.sessionId, paid ? 'completed' : remote.status === 'CANCELED' ? 'canceled' : 'expired', session.id],
    );
    // Completion remains authoritative after expiry; duplicate events do not notify again.
    await connection.execute(
      `UPDATE payments SET status = ?, paid_at = CASE WHEN ? = 'paid' THEN COALESCE(paid_at, NOW()) ELSE paid_at END WHERE id = ?`,
      [paid ? 'paid' : 'expired', paid ? 'paid' : 'expired', payment.id],
    );
    if (paid) {
      notification = await redeemAndNotify(
        connection, Number(booking.customerId), known.booking_id, String(booking.code),
        booking.status === 'cancelled',
      );
    } else {
      notification = await insertPaymentExpiredNotification(
        connection, Number(booking.customerId), known.booking_id, String(booking.code),
      );
    }
    await connection.commit();
    committed = true;
    return { ok: true, status: paid ? 'paid' : 'expired' };
  } catch (error) { await connection.rollback(); throw error; }
  finally {
    connection.release();
    if (committed && notification) void notifyCustomerNotification(notification);
  }
}

/** Reconcile one specific completed QRIS session. Does not issue a refund. */
export async function reconcileFullRefund(reference: string, amount: number): Promise<void> {
  if (!isMidtransReference(reference) || !validAmount(amount)) throw conflict();
  const [changed] = await pool.execute<ResultSetHeader>(
    `UPDATE payments p
      INNER JOIN payment_sessions ps ON ps.booking_id = p.booking_id AND ps.reference_id = p.gateway_reference
      SET p.status = 'refunded'
      WHERE ps.reference_id = ? AND ps.session_id = ? AND ps.status = 'completed'
        AND ps.method = 'qris' AND p.method = 'qris'
        AND p.status = 'paid' AND p.amount = ? AND ps.amount = ?`,
    [reference, reference, amount, amount],
  );
  if (changed.affectedRows === 1) return;
  const [rows] = await pool.execute<RowDataPacket[]>(
    "SELECT id FROM payments WHERE gateway_reference = ? AND method = 'qris' AND status = 'refunded' AND amount = ?",
    [reference, amount],
  );
  if (!rows.length) throw conflict();
}

export async function confirmAwaitingPayment(connection: PoolConnection, bookingId: number): Promise<void> {
  await connection.execute(
    "UPDATE bookings SET status = 'confirmed', hold_until = CASE WHEN scheduled_date = CURRENT_DATE THEN DATE_ADD(NOW(), INTERVAL 15 SECOND) ELSE NULL END WHERE id = ? AND status = 'awaiting_payment'",
    [bookingId],
  );
}

async function redeemAndNotify(connection: PoolConnection, customerId: number, bookingId: number, code: string, cancelledBooking: boolean): Promise<CustomerNotificationEvent> {
  await confirmAwaitingPayment(connection, bookingId);
  await connection.execute("UPDATE promo_usages SET status = 'redeemed' WHERE booking_id = ? AND status = 'reserved'", [bookingId]);
  return insertPaymentAcceptedNotification(connection, customerId, bookingId, code, cancelledBooking);
}

/** Legacy path remains for cash tests/integrations; digital settles only through session verification. */
export async function applyPaymentEvent(event: {
  bookingId: number;
  status: 'paid' | 'failed' | 'expired';
  amount: number;
  reference: string | null;
}): Promise<WebhookResult> {
  const connection = await pool.getConnection();
  let notification: CustomerNotificationEvent | undefined;
  let committed = false;
  try {
    await connection.beginTransaction();
    const [bookings] = await connection.execute<RowDataPacket[]>(
      'SELECT customer_id AS customerId, booking_code AS code, status FROM bookings WHERE id = ? FOR UPDATE', [event.bookingId],
    );
    const [sessions] = await connection.execute<Session[]>(
      'SELECT id, reference_id, status FROM payment_sessions WHERE booking_id = ? ORDER BY id DESC FOR UPDATE', [event.bookingId],
    );
    const [payments] = await connection.execute<RowDataPacket[]>(
      'SELECT * FROM payments WHERE booking_id = ? FOR UPDATE', [event.bookingId],
    );
    const booking = bookings[0];
    const payment = payments[0];
    if (!booking || !payment) { await connection.rollback(); return { ok: false, reason: 'NOT_FOUND' }; }
    if (payment.method !== 'cash' || sessions.some((session) => !isMidtransReference(session.reference_id) &&
        ['active', 'creating', 'unknown', 'completed'].includes(session.status))) throw conflict();
    if (!sameAmount(Number(payment.amount), event.amount)) { await connection.rollback(); return { ok: false, reason: 'AMOUNT_MISMATCH' }; }
    const current = String(payment.status) as PaymentStatus;
    if (current === event.status) { await connection.rollback(); return { ok: true, status: current }; }
    if (!canTransitionPayment(current, event.status)) throw new PaymentTransitionError(current, event.status);
    await connection.execute(
      `UPDATE payments SET status = ?, gateway_reference = COALESCE(?, gateway_reference),
       paid_at = CASE WHEN ? = 'paid' THEN NOW() ELSE paid_at END WHERE id = ?`,
      [event.status, event.reference, event.status, payment.id],
    );
    if (event.status === 'paid') {
      notification = await redeemAndNotify(
        connection, Number(booking.customerId), event.bookingId, String(booking.code),
        booking.status === 'cancelled',
      );
    } else if (event.status === 'expired') {
      notification = await insertPaymentExpiredNotification(
        connection, Number(booking.customerId), event.bookingId, String(booking.code),
      );
    }
    await connection.commit();
    committed = true;
    return { ok: true, status: event.status };
  } catch (error) { await connection.rollback(); throw error; }
  finally {
    connection.release();
    if (committed && notification) void notifyCustomerNotification(notification);
  }
}
