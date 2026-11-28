import { and, count, eq, inArray, isNotNull, ne, notInArray, sql } from 'drizzle-orm';
import { bookings } from '../models/bookings.js';
import { cleaners } from '../models/cleaners.js';
import { payments } from '../models/payments.js';
import { promoUsages } from '../models/promo-usages.js';
import { promos } from '../models/promos.js';
import { services } from '../models/services.js';
import {
  type BookingAvailabilityExecutor,
  type BookingAvailabilityRepositoryPort,
  type BookingInterval,
  type BookingServiceAvailability,
  type ExpiredHold,
} from '../types/booking-availability.js';

const CANCELLED_STATUSES = ['cancelled', 'rescheduled'] as const;

export function createBookingAvailabilityRepository(
  executor: BookingAvailabilityExecutor,
): BookingAvailabilityRepositoryPort {
  return {
    async slotUsageRows(isoDate) {
      const rows = await executor
        .select({
          slot: sql<string>`TIME_FORMAT(${bookings.scheduledStartTime}, '%H:%i')`,
          total: count(),
        })
        .from(bookings)
        .where(
          and(
            sql`${bookings.scheduledDate} = ${isoDate}`,
            notInArray(bookings.status, [...CANCELLED_STATUSES]),
          ),
        )
        .groupBy(sql`TIME_FORMAT(${bookings.scheduledStartTime}, '%H:%i')`);
      return rows.map((row) => ({ slot: String(row.slot), total: Number(row.total ?? 0) }));
    },

    async findService(serviceId): Promise<BookingServiceAvailability | null> {
      const rows = await executor
        .select({ isActive: services.isActive, durationMinutes: services.durationMinutes })
        .from(services)
        .where(eq(services.id, serviceId))
        .limit(1);
      const row = rows[0];
      return row ? { isActive: Boolean(row.isActive), durationMinutes: Number(row.durationMinutes) } : null;
    },

    async countActiveCleaners(): Promise<number> {
      const rows = await executor
        .select({ total: count() })
        .from(cleaners)
        .where(eq(cleaners.isActive, true));
      return Number(rows[0]?.total ?? 0);
    },

    async overlappingBookingIntervals(
      date,
      windowEndMinutes,
      excludeId,
    ): Promise<BookingInterval[]> {
      const rows = await executor
        .select({
          start: sql<number>`TIMESTAMPDIFF(MINUTE, TIMESTAMP(${date}), TIMESTAMP(${bookings.scheduledDate}, ${bookings.scheduledStartTime}))`,
          duration: bookings.serviceDurationMinutes,
        })
        .from(bookings)
        .where(
          and(
            notInArray(bookings.status, [...CANCELLED_STATUSES]),
            ne(bookings.id, excludeId),
            sql`TIMESTAMP(${bookings.scheduledDate}, ${bookings.scheduledStartTime}) < TIMESTAMPADD(MINUTE, ${windowEndMinutes}, TIMESTAMP(${date}))`,
            sql`TIMESTAMPADD(MINUTE, ${bookings.serviceDurationMinutes}, TIMESTAMP(${bookings.scheduledDate}, ${bookings.scheduledStartTime})) > TIMESTAMP(${date})`,
          ),
        );
      return rows.map((row) => ({ start: Number(row.start), duration: Number(row.duration) }));
    },

    async duplicateSlots(customerId, serviceId, isoDate) {
      const rows = await executor
        .select({
          slot: sql<string>`TIME_FORMAT(${bookings.scheduledStartTime}, '%H:%i')`,
        })
        .from(bookings)
        .where(
          and(
            eq(bookings.customerId, customerId),
            eq(bookings.serviceId, serviceId),
            sql`${bookings.scheduledDate} = ${isoDate}`,
            notInArray(bookings.status, [...CANCELLED_STATUSES]),
          ),
        );
      return rows.map((row) => String(row.slot));
    },

    async selectExpiredHoldIds(): Promise<ExpiredHold[]> {
      const rows = await executor
        .select({ id: bookings.id, promoId: bookings.promoId })
        .from(bookings)
        .where(
          and(
            eq(bookings.status, 'awaiting_payment'),
            isNotNull(bookings.holdUntil),
            sql`${bookings.holdUntil} <= NOW()`,
          ),
        );
      return rows.map((row) => ({ id: Number(row.id), promoId: row.promoId === null ? null : Number(row.promoId) }));
    },

    async cancelExpiredBookings(ids, reason) {
      await executor
        .update(bookings)
        .set({ status: 'cancelled', cancellationReason: reason })
        .where(and(inArray(bookings.id, ids), eq(bookings.status, 'awaiting_payment')));
    },

    async expirePendingPayments(ids) {
      await executor
        .update(payments)
        .set({ status: 'expired' })
        .where(and(inArray(payments.bookingId, ids), eq(payments.status, 'pending')));
    },

    async releaseReservedPromoUsages(ids) {
      await executor
        .update(promoUsages)
        .set({ status: 'released' })
        .where(and(inArray(promoUsages.bookingId, ids), eq(promoUsages.status, 'reserved')));
    },

    async decrementPromoUsedCount(promoId) {
      await executor
        .update(promos)
        .set({ usedCount: sql`CASE WHEN ${promos.usedCount} > 0 THEN ${promos.usedCount} - 1 ELSE 0 END` })
        .where(eq(promos.id, promoId));
    },
  };
}
