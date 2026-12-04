import { and, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { database } from '../../config/database.js';
import { bookings as orders } from '../../models/bookings.js';
import { cleaners } from '../../models/cleaners.js';
import { payments } from '../../models/payments.js';
import { AppError } from '../../lib/AppError.js';
import { assignCleaner, AssignmentConflictError } from './cleaner-assignment.js';
import { createLinkToken, linkExpiresAt } from './cleaner-task-link.js';
import { sendAutomaticAssignmentLink } from './cleaner-assignment-whatsapp.js';

const INTERVAL_MS = 15_000;
const BATCH_SIZE = 20;
const TRY_NEXT_CLEANER = new Set([
  'STAFF_SHIFT_MISMATCH', 'STAFF_UNAVAILABLE', 'CLEANER_REST_REQUIRED', 'STAFF_ON_LEAVE',
]);
const TRY_LATER = new Set(['AUTO_ASSIGN_NOT_READY', 'BOOKING_ON_HOLD', 'PAYMENT_REQUIRED']);

export async function assignPendingBookings(afterId: number): Promise<number> {
  const bookings = await database.select({ id: orders.id })
    .from(orders)
    .innerJoin(payments, eq(payments.bookingId, orders.id))
    .where(and(
      gt(orders.id, afterId),
      eq(orders.status, 'confirmed'),
      or(and(eq(payments.method, 'cash'), eq(payments.status, 'pending')), eq(payments.status, 'paid')),
      sql`${orders.scheduledDate} = DATE(UTC_TIMESTAMP() + INTERVAL 7 HOUR)`,
      sql`TIMESTAMP(${orders.scheduledDate}, ${orders.scheduledStartTime}) > UTC_TIMESTAMP() + INTERVAL 7 HOUR`,
      sql`TIMESTAMP(${orders.scheduledDate}, ${orders.scheduledStartTime}) <= DATE_ADD(UTC_TIMESTAMP() + INTERVAL 7 HOUR, INTERVAL 30 MINUTE)`,
      or(isNull(orders.holdUntil), sql`${orders.holdUntil} <= NOW()`),
      sql`NOT EXISTS (SELECT 1 FROM cleaner_assignments ca WHERE ca.booking_id = ${orders.id})`,
    ))
    .orderBy(orders.id)
    .limit(BATCH_SIZE);
  for (const { id } of bookings) {
    const candidates = await database.select({ id: cleaners.id, phone: cleaners.phone })
      .from(cleaners)
      .innerJoin(orders, eq(orders.id, id))
      .where(and(
        eq(cleaners.isActive, true),
        eq(cleaners.status, 'available'),
        sql`EXISTS (
          SELECT 1 FROM staff_shifts s
          WHERE s.cleaner_id = ${cleaners.id}
            AND (s.is_daily = true OR s.schedule_date = ${orders.scheduledDate})
            AND s.status <> 'Nonaktif'
            AND s.start_time <= ${orders.scheduledStartTime} AND s.end_time > ${orders.scheduledStartTime}
        )
        AND NOT EXISTS (
          SELECT 1 FROM cutis leave_period
          WHERE leave_period.cleaner_id = ${cleaners.id}
            AND leave_period.status <> 'Nonaktif'
            AND leave_period.start_date <= ${orders.scheduledDate}
            AND leave_period.end_date >= ${orders.scheduledDate}
        )`,
      ))
      .orderBy(sql`(
        SELECT COUNT(*)
        FROM cleaner_assignments ca
        JOIN bookings booked ON booked.id = ca.booking_id
        WHERE ca.cleaner_id = ${cleaners.id} AND booked.scheduled_date = ${orders.scheduledDate}
          AND ca.link_status <> 'revoked' AND booked.status NOT IN ('cancelled', 'rescheduled')
          AND EXISTS (
            SELECT 1 FROM staff_shifts load_shift
            WHERE load_shift.cleaner_id = ${cleaners.id}
              AND (load_shift.is_daily = true OR load_shift.schedule_date = ${orders.scheduledDate})
              AND load_shift.status <> 'Nonaktif'
              AND load_shift.start_time <= ${orders.scheduledStartTime}
              AND load_shift.end_time > ${orders.scheduledStartTime}
              AND load_shift.start_time <= booked.scheduled_start_time
              AND load_shift.end_time > booked.scheduled_start_time
          )
      )`, cleaners.id);
    for (const candidate of candidates) {
      const token = createLinkToken();
      try {
        await assignCleaner({
          bookingId: Number(id),
          cleanerId: Number(candidate.id),
          adminId: null,
          token,
          expiresAt: linkExpiresAt(),
        });
      } catch (error) {
        if (error instanceof AssignmentConflictError) continue;
        if (error instanceof AppError && error.code) {
          if (TRY_NEXT_CLEANER.has(error.code)) continue;
          if (TRY_LATER.has(error.code)) break;
        }
        console.error('Penugasan otomatis perlu dicoba kembali untuk pesanan', id, error);
        break;
      }
      const delivery = await sendAutomaticAssignmentLink(String(candidate.phone ?? ''), token);
      if (delivery !== 'provider_accepted') {
        console.warn('WhatsApp penugasan otomatis belum diterima provider.', {
          bookingId: id, cleanerId: candidate.id, delivery,
        });
      }
      break;
    }
  }
  return bookings.length === BATCH_SIZE ? Number(bookings.at(-1)!.id) : 0;
}

export function startAutoAssignment(): () => void {
  if (process.env.CLEANGO_AUTO_ASSIGN_ENABLED !== 'true') return () => {};
  let cursor = 0;
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      cursor = await assignPendingBookings(cursor);
    } catch (error) {
      console.error('Penugasan otomatis gagal pada satu putaran:', error);
    } finally {
      running = false;
    }
  }, INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
