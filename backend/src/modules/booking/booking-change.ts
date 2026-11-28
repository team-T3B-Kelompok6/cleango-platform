import { drizzle } from 'drizzle-orm/mysql2';
import { createPromoRepository } from '../../repositories/promo.repository.js';
import { pool } from '../../lib/db.js';
import type { RowDataPacket } from 'mysql2';
import { notifyCustomerNotification } from '../../lib/firebase-push.js';
import {
  insertBookingCancelledNotification,
  insertBookingRescheduledNotification,
  type CustomerNotificationEvent,
} from '../notifications/notification.model.js';
import {
  validateBookingDate,
  isValidSlot,
  acquireCapacityLock,
  isSlotLeadTimePassed,
  capacityBoard,
  isLockConflict,
  releaseCapacityConnection,
} from './booking-availability.js';

export type CancelBookingFailure =
  | 'NOT_FOUND'
  | 'NOT_ALLOWED'
  | 'ALREADY_ASSIGNED';

export async function cancelCustomerBooking(
  customerId: number,
  bookingId: number,
): Promise<{ ok: true } | { ok: false; reason: CancelBookingFailure }> {
  const connection = await pool.getConnection();
  let notification: CustomerNotificationEvent | undefined;
  let committed = false;
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT b.status, b.booking_code AS code, b.promo_id AS promoId, ca.id AS assignmentId
       FROM bookings b
       LEFT JOIN cleaner_assignments ca ON ca.booking_id = b.id
       WHERE b.id = ? AND b.customer_id = ?
       FOR UPDATE`,
      [bookingId, customerId],
    );
    const row = rows[0];
    if (!row) {
      await connection.rollback();
      return { ok: false, reason: 'NOT_FOUND' };
    }
    if (row.status !== 'confirmed' && row.status !== 'awaiting_payment') {
      await connection.rollback();
      return { ok: false, reason: 'NOT_ALLOWED' };
    }
    if (row.assignmentId !== null) {
      await connection.rollback();
      return { ok: false, reason: 'ALREADY_ASSIGNED' };
    }
    if (row.promoId != null) {
      await createPromoRepository(drizzle(connection)).releaseBookingUsage(
        bookingId, Number(row.promoId),
      );
    }
    await connection.execute(
      `UPDATE bookings
       SET status = 'cancelled',
           cancellation_reason = 'Dibatalkan customer.'
       WHERE id = ?`,
      [bookingId],
    );
    await connection.execute(
      `INSERT INTO booking_status_history
         (booking_id, status, actor_type, actor_user_id, notes)
       VALUES (?, 'cancelled', 'customer', ?, 'Dibatalkan customer.')`,
      [bookingId, customerId],
    );
    notification = await insertBookingCancelledNotification(
      connection, customerId, bookingId, String(row.code),
    );
    await connection.commit();
    committed = true;
    return { ok: true };
  } catch (error) {
    try {
      await connection.rollback();
    } catch {
      // rollback after an explicit rollback is a no-op
    }
    throw error;
  } finally {
    connection.release();
    if (committed && notification) void notifyCustomerNotification(notification);
  }
}

export type RescheduleBookingFailure =
  | CancelBookingFailure
  | 'SLOT_FULL'
  | 'DUPLICATE'
  | 'BUSY'
  | 'SERVICE_INACTIVE'
  | 'INVALID_DATE'
  | 'PAST_DATE'
  | 'TOO_FAR'
  | 'INVALID_SLOT'
  | 'SLOT_CLOSED';

export async function rescheduleCustomerBooking(
  customerId: number,
  bookingId: number,
  date: string,
  time: string,
): Promise<{ ok: true } | { ok: false; reason: RescheduleBookingFailure }> {
  const issue = validateBookingDate(date);
  if (issue) return { ok: false, reason: issue.code };
  if (!isValidSlot(time)) return { ok: false, reason: 'INVALID_SLOT' };
  const connection = await pool.getConnection();
  let locked = false;
  let notification: CustomerNotificationEvent | undefined;
  let committed = false;
  try {
    if (!(await acquireCapacityLock(connection))) return { ok: false, reason: 'BUSY' };
    locked = true;
    await connection.beginTransaction();
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT b.status, b.booking_code AS code, b.service_id AS serviceId, b.service_duration_minutes AS duration,
         DATE_FORMAT(b.scheduled_date, '%Y-%m-%d') AS date,
         TIME_FORMAT(b.scheduled_start_time, '%H:%i') AS time,
         ca.id AS assignmentId,
         (b.hold_until IS NOT NULL AND b.hold_until <= NOW()) AS holdExpired
       FROM bookings b
       LEFT JOIN cleaner_assignments ca ON ca.booking_id = b.id
       WHERE b.id = ? AND b.customer_id = ? FOR UPDATE`,
      [bookingId, customerId],
    );
    const row = rows[0];
    let reason: RescheduleBookingFailure | undefined;
    if (!row) reason = 'NOT_FOUND';
    else if (row.status !== 'confirmed' && row.status !== 'awaiting_payment') reason = 'NOT_ALLOWED';
    else if (row.status === 'awaiting_payment' && Number(row.holdExpired) === 1) reason = 'NOT_ALLOWED';
    else if (row.assignmentId !== null) reason = 'ALREADY_ASSIGNED';
    else if (validateBookingDate(date)) reason = validateBookingDate(date)!.code;
    else if (isSlotLeadTimePassed(date, time)) reason = 'SLOT_CLOSED';
    if (reason) {
      await connection.rollback();
      return { ok: false, reason };
    }
    const [services] = await connection.execute<RowDataPacket[]>(
      'SELECT id FROM services WHERE id = ? AND is_active = TRUE LIMIT 1', [row!.serviceId],
    );
    if (!services[0]) {
      await connection.rollback();
      return { ok: false, reason: 'SERVICE_INACTIVE' };
    }
    if (row!.date === date && row!.time === time) {
      await connection.commit();
      return { ok: true };
    }
    const [existing] = await connection.execute<RowDataPacket[]>(
      `SELECT id FROM bookings
       WHERE customer_id = ? AND service_id = ? AND scheduled_date = ? AND scheduled_start_time = ?
         AND status NOT IN ('cancelled', 'rescheduled') AND id <> ?`,
      [customerId, row!.serviceId, date, `${time}:00`, bookingId],
    );
    if (existing.length > 0) reason = 'DUPLICATE';
    if (!reason) {
      const { usage, capacity } = await capacityBoard(connection, date, Number(row!.duration), bookingId);
      if (usage[time] >= capacity) reason = 'SLOT_FULL';
    }
    if (reason) {
      await connection.rollback();
      return { ok: false, reason };
    }
    await connection.execute(
      `UPDATE bookings SET scheduled_date = ?, scheduled_start_time = ?,
         scheduled_end_time = CASE WHEN scheduled_end_time IS NULL THEN NULL
           ELSE ADDTIME(?, SEC_TO_TIME(service_duration_minutes * 60)) END
       WHERE id = ?`,
      [date, `${time}:00`, `${time}:00`, bookingId],
    );
    await connection.execute(
      `INSERT INTO booking_status_history (booking_id, status, actor_type, actor_user_id, notes)
       VALUES (?, ?, 'customer', ?, ?)`,
      [bookingId, row!.status, customerId,
        `Jadwal diubah dari ${row!.date} ${row!.time} ke ${date} ${time}.`],
    );
    notification = await insertBookingRescheduledNotification(
      connection, customerId, bookingId, String(row!.code),
      `${row!.date} ${row!.time}`, `${date} ${time}`,
    );
    await connection.commit();
    committed = true;
    return { ok: true };
  } catch (error) {
    await connection.rollback();
    if (isLockConflict(error)) return { ok: false, reason: 'BUSY' };
    throw error;
  } finally {
    await releaseCapacityConnection(connection, locked);
    if (committed && notification) void notifyCustomerNotification(notification);
  }
}
