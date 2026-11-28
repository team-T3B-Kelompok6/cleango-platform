import type { PaymentMethod } from './payment-gateway.js';
import type { PaymentStatus } from './payment-status.js';
import { getEnv } from '../../config/env.js';
import { pool } from '../../lib/db.js';
import type { Session } from './payment-events.js';
import type { RowDataPacket, ResultSetHeader } from 'mysql2';
import {
  CLOSED_BOOKING_STATUSES,
  isMidtransReference,
  conflict,
  confirmAwaitingPayment,
  validAmount,
  matchesRemote,
  applyMidtransSessionEvent,
} from './payment-events.js';
import { AppError } from '../../lib/AppError.js';
import { randomUUID } from 'node:crypto';
import { insertCustomerNotification } from '../notifications/notification.model.js';
import { notifyCustomerNotification } from '../../lib/firebase-push.js';
import {
  readSession as readMidtransSession,
  createSession as createMidtransSession,
} from './midtrans.js';

export const PAYMENT_METHODS: PaymentMethod[] = ['qris', 'cash'];

export type StartPaymentResult =
  | { ok: true; status: PaymentStatus; checkoutUrl?: string | null; expiresAt?: string | null }
  | { ok: false; reason: 'NOT_FOUND' | 'CLOSED' | 'GATEWAY_UNAVAILABLE' };

/** All writers lock booking, then session, then payment. HTTP runs outside transactions. */
export async function startBookingPayment(
  customerId: number,
  bookingId: number,
  method: PaymentMethod,
): Promise<StartPaymentResult> {
  if (!PAYMENT_METHODS.includes(method)) return { ok: false, reason: 'GATEWAY_UNAVAILABLE' };
  const env = method === 'cash' ? null : getEnv();
  const connection = await pool.getConnection();
  let reservation: Session;
  try {
    await connection.beginTransaction();
    const [bookings] = await connection.execute<RowDataPacket[]>(
      'SELECT id, status, total_amount AS total FROM bookings WHERE id = ? AND customer_id = ? FOR UPDATE',
      [bookingId, customerId],
    );
    const booking = bookings[0];
    if (!booking) { await connection.rollback(); return { ok: false, reason: 'NOT_FOUND' }; }
    const [sessions] = await connection.execute<Session[]>(
      'SELECT * FROM payment_sessions WHERE booking_id = ? ORDER BY id DESC FOR UPDATE', [bookingId],
    );
    const latest = sessions[0];
    const [payments] = await connection.execute<RowDataPacket[]>(
      'SELECT * FROM payments WHERE booking_id = ? FOR UPDATE', [bookingId],
    );
    const payment = payments[0];
    if (payment?.status === 'refunded') { await connection.rollback(); return { ok: false, reason: 'CLOSED' }; }
    if (payment?.status === 'paid') { await connection.rollback(); return { ok: true, status: 'paid' }; }
    if (CLOSED_BOOKING_STATUSES.includes(String(booking.status))) { await connection.rollback(); return { ok: false, reason: 'CLOSED' }; }
    // Unreconciled legacy rows must block every new charge, even behind a newer session.
    if (sessions.some((session) => !isMidtransReference(session.reference_id) &&
        ['active', 'creating', 'unknown', 'completed'].includes(session.status))) throw conflict();
    if (latest && ['creating', 'unknown', 'completed'].includes(latest.status)) throw conflict();
    if (method === 'cash') {
      if (latest?.status === 'active') throw conflict();
      const awaitingPayment = booking.status === 'awaiting_payment';
      if (payment?.method === 'cash' && !awaitingPayment) {
        await connection.commit();
        return { ok: true, status: 'pending' };
      }
      await connection.execute(
        `INSERT INTO payments (booking_id, method, amount, status, gateway_reference)
         VALUES (?, 'cash', ?, 'pending', NULL)
         ON DUPLICATE KEY UPDATE method = 'cash', amount = VALUES(amount), status = 'pending',
           gateway_reference = NULL, failed_reason = NULL`, [bookingId, Number(booking.total)],
      );
      await confirmAwaitingPayment(connection, bookingId);
      const notice = awaitingPayment
        ? await insertCustomerNotification(connection, {
            userId: customerId,
            bookingId,
            type: 'order',
            title: 'Pesanan dikonfirmasi',
            message: 'Mohon tunggu pemilihan petugas.',
          })
        : undefined;
      await connection.commit();
      if (notice) void notifyCustomerNotification(notice);
      return { ok: true, status: 'pending' };
    }
    if (!env?.MIDTRANS_SERVER_KEY) {
      await connection.rollback(); return { ok: false, reason: 'GATEWAY_UNAVAILABLE' };
    }
    if (payment?.method === 'cash') throw conflict();
    if (latest?.status === 'active') {
      if (!latest.session_id || (payment && payment.gateway_reference !== latest.reference_id)) throw conflict();
      reservation = { ...latest, amount: Number(latest.amount) };
    } else {
      if (payment && (!latest || payment.gateway_reference !== latest.reference_id)) throw conflict();
      const amount = Number(booking.total);
      if (!validAmount(amount)) throw new AppError(422, 'Invalid booking payment amount', 'INVALID_PAYMENT_AMOUNT');
      const referenceId = `mid-${randomUUID()}`;
      const [insert] = await connection.execute<ResultSetHeader>(
        `INSERT INTO payment_sessions (booking_id, reference_id, method, amount, status)
         VALUES (?, ?, ?, ?, 'creating')`, [bookingId, referenceId, method, amount],
      );
      await connection.execute(
        `INSERT INTO payments (booking_id, method, amount, status, gateway_reference)
         VALUES (?, ?, ?, 'pending', ?)
         ON DUPLICATE KEY UPDATE method = VALUES(method), amount = VALUES(amount), status = 'pending',
           gateway_reference = VALUES(gateway_reference), failed_reason = NULL`,
        [bookingId, method, amount, referenceId],
      );
      reservation = { id: insert.insertId, booking_id: bookingId, reference_id: referenceId,
        session_id: null, method, amount, checkout_url: null, expires_at: null, status: 'creating' } as Session;
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { connection.release(); }

  if (!isMidtransReference(reservation.reference_id)) throw conflict();
  if (reservation.status === 'active') {
    const expiresAt = reservation.expires_at instanceof Date ? reservation.expires_at.toISOString() : reservation.expires_at;
    let remote: Awaited<ReturnType<typeof readMidtransSession>>;
    try { remote = await readMidtransSession(reservation.session_id!); }
    catch (error) {
      if (error instanceof AppError && error.code === 'MIDTRANS_NOT_CHARGED') {
        return { ok: true, status: 'pending', checkoutUrl: reservation.checkout_url, expiresAt };
      }
      throw error;
    }
    if (!matchesRemote(reservation, remote)) throw conflict();
    if (remote.status === 'COMPLETED' || remote.status === 'EXPIRED' || remote.status === 'CANCELED') {
      const result = await applyMidtransSessionEvent({ sessionId: remote.sessionId, referenceId: remote.referenceId,
        status: remote.status === 'COMPLETED' ? 'paid' : 'expired', amount: remote.amount });
      if (!result.ok) throw conflict();
      return { ok: true, status: result.status, checkoutUrl: null, expiresAt: remote.expiresAt };
    }
    return { ok: true, status: 'pending', checkoutUrl: remote.checkoutUrl ?? reservation.checkout_url,
      expiresAt: remote.expiresAt ?? expiresAt };
  }

  try {
    const remote = await createMidtransSession({ referenceId: reservation.reference_id, bookingId, customerId,
      amount: Number(reservation.amount), method: reservation.method });
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.execute('SELECT id FROM bookings WHERE id = ? FOR UPDATE', [bookingId]);
      const [sessions] = await conn.execute<Session[]>('SELECT * FROM payment_sessions WHERE id = ? FOR UPDATE', [reservation.id]);
      const current = sessions[0];
      const [payments] = await conn.execute<RowDataPacket[]>('SELECT * FROM payments WHERE booking_id = ? FOR UPDATE', [bookingId]);
      if (!current || (current.session_id && current.session_id !== remote.sessionId)) throw conflict();
      if (current.status === 'completed') {
        await conn.commit(); return { ok: true, status: 'paid' };
      }
      if (payments[0]?.gateway_reference !== reservation.reference_id) throw conflict();
      if (current.status !== 'creating') {
        await conn.commit(); return { ok: true, status: payments[0].status as PaymentStatus, checkoutUrl: null };
      }
      await conn.execute(
        `UPDATE payment_sessions SET session_id = ?, checkout_url = ?, expires_at = ?, status = 'active' WHERE id = ?`,
        [remote.sessionId, remote.checkoutUrl, remote.expiresAt ? new Date(remote.expiresAt) : null, reservation.id],
      );
      const notice = await insertCustomerNotification(conn, {
        userId: customerId,
        bookingId,
        type: 'order',
        title: 'Menunggu Pembayaran',
        message: 'Selesaikan pembayaran sebelum batas waktu agar pesanan dapat dikonfirmasi.',
      });
      await conn.commit();
      void notifyCustomerNotification(notice);
      return { ok: true, status: 'pending', checkoutUrl: remote.checkoutUrl, expiresAt: remote.expiresAt };
    } catch (error) { await conn.rollback(); throw error; }
    finally { conn.release(); }
  } catch (error) {
    // Timeout may mean remote creation succeeded. Never remove or reopen reservation.
    await pool.execute("UPDATE payment_sessions SET status = 'unknown' WHERE id = ? AND status = 'creating'", [reservation.id]);
    throw error;
  }
}

/** Poll existing owned sessions only; never reserve or create a charge. */
export async function refreshBookingPayment(customerId: number, bookingId: number): Promise<void> {
  const [rows] = await pool.execute<Session[]>(
    `SELECT ps.* FROM payment_sessions ps
     INNER JOIN bookings b ON b.id = ps.booking_id
     LEFT JOIN payments p ON p.booking_id = ps.booking_id
     WHERE ps.booking_id = ? AND b.customer_id = ? AND (
       (ps.reference_id NOT LIKE 'mid-%' AND ps.status IN ('active', 'creating', 'unknown', 'completed')) OR
       (p.gateway_reference = ps.reference_id
        AND ps.status IN ('active', 'creating', 'unknown', 'expired', 'canceled')
        AND p.status IN ('pending', 'failed', 'expired') AND p.method <> 'cash'))
     ORDER BY ps.id DESC`,
    [bookingId, customerId],
  );
  if (rows.some((session) => !isMidtransReference(session.reference_id))) throw conflict();
  const pending = rows[0];
  if (!pending) return;
  const lookupId = pending.session_id ?? pending.reference_id;
  if (!lookupId) return;

  let remote: Awaited<ReturnType<typeof readMidtransSession>>;
  try { remote = await readMidtransSession(lookupId); }
  catch (error) {
    if (error instanceof AppError && error.code === 'MIDTRANS_NOT_CHARGED') return;
    throw error;
  }
  if (!matchesRemote({ ...pending, session_id: lookupId } as Session, remote)) throw conflict();
  if (remote.status === 'COMPLETED' || remote.status === 'EXPIRED' || remote.status === 'CANCELED') {
    const result = await applyMidtransSessionEvent({ sessionId: remote.sessionId, referenceId: remote.referenceId,
      status: remote.status === 'COMPLETED' ? 'paid' : 'expired', amount: remote.amount });
    if (!result.ok) throw conflict();
  }
}

export async function findPaymentForBooking(
  customerId: number,
  bookingId: number,
): Promise<{ method: PaymentMethod; status: PaymentStatus; amount: number } | null> {
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT p.method, p.status, p.amount FROM payments p
     INNER JOIN bookings b ON b.id = p.booking_id WHERE p.booking_id = ? AND b.customer_id = ? LIMIT 1`,
    [bookingId, customerId],
  );
  const row = rows[0];
  return row ? { method: row.method as PaymentMethod, status: row.status as PaymentStatus, amount: Number(row.amount) } : null;
}
