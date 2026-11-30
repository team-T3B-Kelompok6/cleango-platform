import { and, eq, inArray, sql } from 'drizzle-orm';
import { bookings } from '../models/bookings.js';
import { bookingStatusHistory } from '../models/booking-status-history.js';
import type { LeasedDatabase } from '../types/connection-lease.js';

export interface CancelledBookingRow {
  bookingId: number;
  cancelledAt: Date;
}

// Driver mysql2 proyek memakai timezone 'Z', sedangkan sesi MySQL tidak
// dijamin UTC. Bandingkan epoch yang dihitung SQL dengan epoch JS; hasil Date
// juga dibangun dari epoch agar tidak bergantung onversi string timestamp.
function epochToDate(value: unknown): Date | null {
  const millis = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(millis)) return null;
  return new Date(millis);
}

// Satu query teragregasi untuk semua pesanan cancelled: waktu pembatalan
// terakhir sah saja yang dipakai. Status current ikut disaring agar pembatalan
// lama yang sudah diikuti event lebih baru tidak menyembunyikan pesanan.
export async function findLastCancellationBefore(
  db: LeasedDatabase,
  bookingIds: readonly number[],
  before: Date,
): Promise<CancelledBookingRow[]> {
  if (bookingIds.length === 0) return [];
  const rows = await db
    .select({
      bookingId: bookingStatusHistory.bookingId,
      cancelledAtMs: sql<number>`UNIX_TIMESTAMP(MAX(${bookingStatusHistory.createdAt})) * 1000`,
    })
    .from(bookingStatusHistory)
    .innerJoin(bookings, eq(bookings.id, bookingStatusHistory.bookingId))
    .where(and(
      eq(bookings.status, 'cancelled'),
      eq(bookingStatusHistory.status, 'cancelled'),
      inArray(bookingStatusHistory.bookingId, [...bookingIds]),
    ))
    .groupBy(bookingStatusHistory.bookingId)
    .having(
      sql`(UNIX_TIMESTAMP(MAX(${bookingStatusHistory.createdAt})) * 1000) <= ${before.getTime()}`,
    );
  return rows
    .map((row) => ({
      bookingId: Number(row.bookingId),
      cancelledAt: epochToDate(row.cancelledAtMs),
    }))
    .filter((row): row is CancelledBookingRow => row.cancelledAt !== null);
}
