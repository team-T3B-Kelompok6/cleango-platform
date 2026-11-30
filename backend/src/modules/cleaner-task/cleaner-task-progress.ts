import type { TaskStage } from './cleaner-task-read.js';
import { pool } from '../../lib/db.js';
import type { PoolConnection } from 'mysql2/promise';
import type { RowDataPacket, ResultSetHeader } from 'mysql2';
import type { BookingStatus } from '../order/order-status.js';
import type { CustomerNotificationEvent } from '../notifications/notification.model.js';
import { AppError } from '../../lib/AppError.js';
import { canTransition } from '../order/order-status.js';
import {
  insertOrderStatusNotification,
  insertPaymentAcceptedNotification,
} from '../notifications/notification.model.js';
import { notifyCustomerNotification } from '../../lib/firebase-push.js';

const STAGE_STATUS: Record<TaskStage, string> = {
  assigned: 'assigned',
  en_route: 'en_route',
  working: 'in_progress',
  completed: 'completed',
};

const STAGE_COLUMNS: Record<TaskStage, string[] | null> = {
  assigned: null,
  en_route: ['departed_at'],
  working: ['arrived_at', 'started_at'],
  completed: ['completed_at'],
};

export async function saveStage(
  assignmentId: number,
  stage: TaskStage,
  summary?: string,
  checked?: boolean,
): Promise<void> {
  const columns = STAGE_COLUMNS[stage];
  if (!columns) return;
  const sets = [
    ...columns.map((column) => `${column} = COALESCE(${column}, NOW())`),
    'updated_at = NOW()',
  ];
  const values: (string | number | null)[] = [];
  if (summary !== undefined) {
    sets.push('summary = ?');
    values.push(summary);
  }
  if (checked !== undefined) {
    sets.push('report_checked = ?');
    values.push(checked ? 1 : 0);
  }
  await pool.execute(
    `INSERT INTO cleaner_task_stages (assignment_id, ${columns.join(', ')})
     VALUES (?, ${columns.map(() => 'NOW()').join(', ')})
     ON DUPLICATE KEY UPDATE ${sets.join(', ')}`,
    [assignmentId, ...values],
  );
}

async function settleCashOnCompletion(
  connection: PoolConnection,
  bookingId: number,
  total: number,
): Promise<boolean> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    'SELECT id, method, status FROM payments WHERE booking_id = ? FOR UPDATE',
    [bookingId],
  );
  const payment = rows[0];
  if (!payment) {
    await connection.execute(
      `INSERT INTO payments (booking_id, method, amount, status, paid_at)
       VALUES (?, 'cash', ?, 'paid', NOW())`,
      [bookingId, total],
    );
    return true;
  }
  if (String(payment.method) === 'cash' && String(payment.status) !== 'paid') {
    await connection.execute(
      "UPDATE payments SET status = 'paid', paid_at = NOW() WHERE id = ?",
      [Number(payment.id)],
    );
    return true;
  }
  return false;
}

export async function syncBookingStatus(
  bookingId: number,
  stage: TaskStage,
  actor: {
    type: 'cleaner' | 'admin' | 'system';
    userId?: number | null;
    cleanerId?: number | null;
  } = { type: 'system' },
): Promise<void> {
  const next = STAGE_STATUS[stage] as BookingStatus;
  const connection = await pool.getConnection();
  const notifications: CustomerNotificationEvent[] = [];
  let committed = false;
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute<RowDataPacket[]>(
      'SELECT status, customer_id AS customerId, booking_code AS code, total_amount AS total FROM bookings WHERE id = ? FOR UPDATE',
      [bookingId],
    );
    if (!rows[0]) {
      await connection.rollback();
      return;
    }
    const current = rows[0].status as BookingStatus;
    if (current === 'awaiting_payment') {
      throw new AppError(
        409,
        'Pesanan belum dikonfirmasi pembayarannya.',
        'PAYMENT_REQUIRED',
      );
    }
    // Repeated or late cleaner events keep the current stage instead of
    // reopening an earlier one.
    if (current === next || !canTransition(current, next)) {
      await connection.rollback();
      return;
    }
    // Block cleaner work stages on unpaid non-cash bookings.
    if (stage === 'en_route' || stage === 'working' || stage === 'completed') {
      const [payRows] = await connection.execute<RowDataPacket[]>(
        'SELECT method, status FROM payments WHERE booking_id = ? FOR UPDATE',
        [bookingId],
      );
      const pay = payRows[0];
      if (
        pay &&
        String(pay.method) !== 'cash' &&
        String(pay.status) !== 'paid'
      ) {
        throw new AppError(
          409,
          'Pesanan non-tunai belum dibayar.',
          'PAYMENT_REQUIRED',
        );
      }
    }
    await connection.execute(
      `UPDATE bookings SET status = ?,
         completed_at = CASE WHEN ? = 'completed' AND completed_at IS NULL THEN NOW() ELSE completed_at END
       WHERE id = ?`,
      [next, next, bookingId],
    );
    const userId = Number(rows[0].customerId);
    const code = String(rows[0].code);
    notifications.push(
      await insertOrderStatusNotification(
        connection,
        userId,
        bookingId,
        code,
        next,
      ),
    );
    if (next === 'completed') {
      const settled = await settleCashOnCompletion(
        connection,
        bookingId,
        Number(rows[0].total),
      );
      if (settled) {
        notifications.push(
          await insertPaymentAcceptedNotification(
            connection,
            userId,
            bookingId,
            code,
          ),
        );
      }
    }
    await connection.execute(
      `INSERT INTO booking_status_history
         (booking_id, status, actor_type, actor_user_id, actor_cleaner_id)
       VALUES (?, ?, ?, ?, ?)`,
      [
        bookingId,
        next,
        actor.type,
        actor.userId ?? null,
        actor.cleanerId ?? null,
      ],
    );
    await connection.commit();
    committed = true;
  } catch (error) {
    try {
      await connection.rollback();
    } catch {
      // rollback after an explicit rollback is a no-op
    }
    throw error;
  } finally {
    connection.release();
    if (committed) {
      for (const item of notifications) {
        void notifyCustomerNotification(item);
      }
    }
  }
}

/**
 * Claims an idempotency key for one assignment. Returns false when the same
 * key was already processed, so the caller can answer without repeating side
 * effects.
 */
export async function claimEventKey(
  assignmentId: number,
  eventKey: string,
  kind: string,
): Promise<boolean> {
  const [result] = await pool.execute<ResultSetHeader>(
    `INSERT IGNORE INTO cleaner_event_keys (assignment_id, event_key, kind)
     VALUES (?, ?, ?)`,
    [assignmentId, eventKey, kind],
  );
  return result.affectedRows > 0;
}
