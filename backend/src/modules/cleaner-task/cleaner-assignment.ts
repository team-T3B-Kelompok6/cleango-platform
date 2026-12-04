import { drizzle } from 'drizzle-orm/mysql2';
import { cleanerOnLeave } from '../cuti/cuti.model.js';
import { createScheduleRepository } from '../../repositories/schedule.repository.js';
import { insertOrderStatusNotification, type CustomerNotificationEvent } from '../notifications/notification.model.js';
import { notifyCustomerNotification } from '../../lib/firebase-push.js';
import { pool } from '../../lib/db.js';
import type { RowDataPacket } from 'mysql2';
import { AppError } from '../../lib/AppError.js';
import { addDays } from '../booking/booking.model.js';
import { hashToken } from './cleaner-task-link.js';
import { encryptLinkToken } from '../../lib/link-token.js';

export class AssignmentConflictError extends Error {
  constructor(
    public readonly bookingCode: string,
    public readonly startTime: string,
  ) {
    super('ASSIGNMENT_CONFLICT');
  }
}

/** Minutes since midnight for a `HH:MM(:SS)` value. */
export function timeToMinutes(value: string): number {
  const [hours = 0, minutes = 0] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

export function intervalsOverlap(
  startA: number,
  durationA: number,
  startB: number,
  durationB: number,
): boolean {
  return startA < startB + durationB && startB < startA + durationA;
}

export async function assignCleaner(input: {
  bookingId: number;
  cleanerId: number;
  adminId: number | null;
  token: string;
  expiresAt: Date;
}): Promise<void> {
  const automatic = input.adminId === null;
  let notification: CustomerNotificationEvent | undefined;
  let committed = false;
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [bookingRows] = await connection.execute<RowDataPacket[]>(
      `SELECT b.booking_code AS code, b.status, b.customer_id AS customerId,
         DATE_FORMAT(b.scheduled_date, '%Y-%m-%d') AS date,
         TIME_FORMAT(b.scheduled_start_time, '%H:%i') AS startTime,
         (b.hold_until > NOW()) AS onHold,
         (b.scheduled_date = DATE(UTC_TIMESTAMP() + INTERVAL 7 HOUR)) AS dueToday,
         (TIMESTAMP(b.scheduled_date, b.scheduled_start_time) > UTC_TIMESTAMP() + INTERVAL 7 HOUR) AS futureStart,
         (TIMESTAMP(b.scheduled_date, b.scheduled_start_time) <= DATE_ADD(UTC_TIMESTAMP() + INTERVAL 7 HOUR, INTERVAL 30 MINUTE)) AS assignmentWindowOpen,
         COALESCE(b.service_duration_minutes, s.duration_minutes, 60) AS duration
       FROM bookings b
       INNER JOIN services s ON s.id = b.service_id
       WHERE b.id = ? FOR UPDATE`,
      [input.bookingId],
    );
    const booking = bookingRows[0];
    if (!booking) {
      await connection.rollback();
      throw new AppError(404, 'Pesanan tidak ditemukan.');
    }
    if (automatic && (
      booking.status !== 'confirmed' || !Number(booking.dueToday) ||
      !Number(booking.futureStart) || !Number(booking.assignmentWindowOpen)
    )) {
      throw new AppError(409, 'Pesanan sudah berubah.', 'AUTO_ASSIGN_NOT_READY');
    }
    if (automatic) {
      const [assignments] = await connection.execute<RowDataPacket[]>(
        'SELECT id FROM cleaner_assignments WHERE booking_id = ? FOR UPDATE',
        [input.bookingId],
      );
      if (assignments.length) {
        throw new AppError(409, 'Pesanan sudah memiliki penugasan.', 'AUTO_ASSIGN_NOT_READY');
      }
    }
    if (booking.status === 'awaiting_payment') {
      throw new AppError(
        409,
        'Pesanan belum dikonfirmasi pembayarannya.',
        'PAYMENT_REQUIRED',
      );
    }
    const [paymentRows] = await connection.execute<RowDataPacket[]>(
      'SELECT method, status FROM payments WHERE booking_id = ? FOR UPDATE',
      [input.bookingId],
    );
    const payment = paymentRows[0];
    const cash = payment?.method === 'cash';
    if (
      (automatic && (!payment || (cash && !['pending', 'paid'].includes(String(payment.status))))) ||
      (payment && !cash && payment.status !== 'paid')
    ) {
      throw new AppError(
        409,
        'Pesanan non-tunai belum dibayar.',
        'PAYMENT_REQUIRED',
      );
    }
    if (Number(booking.onHold) === 1) {
      await connection.rollback();
      throw new AppError(
        409,
        'Pesanan masih dalam masa tahan 15 detik.',
        'BOOKING_ON_HOLD',
      );
    }

    if (
      ['cancelled', 'completed', 'rescheduled'].includes(String(booking.status))
    )
      throw new AppError(
        409,
        'Pesanan ini tidak dapat ditugaskan.',
        'ASSIGNMENT_NOT_ALLOWED',
      );

    // Serialize assignments per cleaner for the same day.
    const [cleaners] = await connection.execute<RowDataPacket[]>(
      'SELECT id, is_active AS active, status FROM cleaners WHERE id = ? FOR UPDATE',
      [input.cleanerId],
    );
    const cleaner = cleaners[0];
    if (!cleaner || !Number(cleaner.active) || (automatic && cleaner.status !== 'available')) {
      throw new AppError(409, 'Petugas tidak tersedia.', 'STAFF_UNAVAILABLE');
    }
    const covered = await createScheduleRepository(drizzle(connection)).hasCoveringStart(
      input.cleanerId, String(booking.date), String(booking.startTime), true, !automatic,
    );
    if (!covered) {
      throw new AppError(409, 'Shift petugas tidak mencakup jam pesanan.', 'STAFF_SHIFT_MISMATCH');
    }
    if (await cleanerOnLeave(input.cleanerId, String(booking.date))) {
      throw new AppError(409, 'Petugas sedang cuti pada tanggal pesanan.', 'STAFF_ON_LEAVE');
    }
    const start = timeToMinutes(String(booking.startTime));
    const duration = Number(booking.duration);
    // First consistent read comes after locking the cleaner. A concurrent
    // assignment for this cleaner commits before this check takes its snapshot.
    const [busyRows] = await connection.execute<RowDataPacket[]>(
      `SELECT b.booking_code AS code,
         TIME_FORMAT(b.scheduled_start_time, '%H:%i') AS startTime
       FROM cleaner_assignments ca
       INNER JOIN bookings b ON b.id = ca.booking_id
       INNER JOIN services s ON s.id = b.service_id
       LEFT JOIN cleaner_task_stages cts ON cts.assignment_id = ca.id
       WHERE ca.cleaner_id = ? AND b.id <> ?
         AND ca.link_status <> 'revoked'
         AND b.status NOT IN ('cancelled', 'rescheduled', 'completed')
         AND (
           (TIMESTAMP(b.scheduled_date, b.scheduled_start_time) < TIMESTAMPADD(MINUTE, ?, TIMESTAMP(?, ?))
            AND TIMESTAMPADD(MINUTE, COALESCE(b.service_duration_minutes, s.duration_minutes, 60),
                TIMESTAMP(b.scheduled_date, b.scheduled_start_time)) > TIMESTAMP(?, ?))
           OR (? AND cts.completed_at IS NULL
               AND COALESCE(cts.started_at, cts.arrived_at, cts.departed_at) IS NOT NULL)
         )
       LIMIT 1`,
      [input.cleanerId, input.bookingId, duration, booking.date, booking.startTime,
        booking.date, booking.startTime, automatic],
    );
    const clash = busyRows[0];
    if (clash) {
      await connection.rollback();
      throw new AssignmentConflictError(
        String(clash.code),
        String(clash.startTime),
      );
    }

    // Jeda 2 jam: tugas baru tidak boleh mulai sebelum 2 jam setelah tugas
    // sebelumnya pada tanggal yang sama selesai.
    const [recentRows] = await connection.execute<RowDataPacket[]>(
      `SELECT b.booking_code AS code,
         DATE_FORMAT(b.scheduled_date, '%Y-%m-%d') AS date,
         TIME_FORMAT(b.scheduled_start_time, '%H:%i') AS startTime,
         COALESCE(b.service_duration_minutes, s.duration_minutes, 60) AS duration
       FROM cleaner_assignments ca
       INNER JOIN bookings b ON b.id = ca.booking_id
       INNER JOIN services s ON s.id = b.service_id
       INNER JOIN cleaner_task_stages cts ON cts.assignment_id = ca.id
       WHERE ca.cleaner_id = ? AND b.id <> ?
         AND cts.completed_at IS NOT NULL
         AND ca.link_status <> 'revoked'`,
      [input.cleanerId, input.bookingId],
    );
    const breakMinutes = 120;
    const restRecent = recentRows.find((row) => {
      const sameDay =
        String(row.date) === String(booking.date) ||
        // Tugas kemarin yang selesai melewati tengah malam juga dihitung.
        (addDays(String(row.date), 1) === String(booking.date) &&
          timeToMinutes(String(row.startTime)) + Number(row.duration) >
            24 * 60);
      if (!sameDay) return false;
      const endMinutes =
        (timeToMinutes(String(row.startTime)) + Number(row.duration)) %
        (24 * 60);
      const startBase = String(row.date) === String(booking.date) ? 0 : 24 * 60;
      const restEnd = startBase + endMinutes + breakMinutes;
      return start < restEnd;
    });
    if (restRecent) {
      await connection.rollback();
      throw new AppError(
        409,
        `Petugas baru saja menyelesaikan tugas ${restRecent.code}. Beri jeda minimal 2 jam sebelum penugasan berikutnya.`,
        'CLEANER_REST_REQUIRED',
      );
    }

    await connection.execute(
      `INSERT INTO cleaner_assignments
         (booking_id, cleaner_id, assigned_by, link_token_hash, link_token_enc, link_expires_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         cleaner_id = VALUES(cleaner_id),
         assigned_by = VALUES(assigned_by),
         assigned_at = NOW(),
         link_token_hash = VALUES(link_token_hash),
         link_token_enc = VALUES(link_token_enc),
         link_expires_at = VALUES(link_expires_at),
         link_status = 'active'`,
      [
        input.bookingId,
        input.cleanerId,
        input.adminId,
        hashToken(input.token),
        encryptLinkToken(input.token),
        input.expiresAt,
      ],
    );
    if (automatic) {
      await connection.execute("UPDATE bookings SET status = 'assigned' WHERE id = ?", [input.bookingId]);
      await connection.execute(
        `INSERT INTO booking_status_history (booking_id, status, actor_type, notes)
         VALUES (?, 'assigned', 'system', 'Petugas tersedia pada shift. Beban jadwal terendah diprioritaskan.')`,
        [input.bookingId],
      );
      notification = await insertOrderStatusNotification(
        connection, Number(booking.customerId), input.bookingId, String(booking.code), 'assigned',
      );
    }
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
    if (committed && notification) void notifyCustomerNotification(notification);
  }
}
