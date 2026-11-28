import { inArray, sql } from 'drizzle-orm';
import { databaseInstant } from '../db/database-instant.js';
import { database } from '../config/database.js';
import { bookings } from '../models/bookings.js';
import { bookingStatusHistory } from '../models/booking-status-history.js';

export interface OrderTimingRecord {
  bookingId: number;
  createdAt: Date | null;
  updatedAt: Date | null;
  completedAt: Date | null;
  lastStatusAt: Date | null;
}

function isPositiveId(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

/**
 * Baca metadata waktu sekaligus untuk banyak pesanan; bukan query per pesanan.
 */
export async function readOrderTimingRecords(
  bookingIds: readonly number[],
): Promise<OrderTimingRecord[]> {
  const ids = [...new Set(bookingIds)].filter(isPositiveId);
  if (ids.length === 0) return [];

  const [bookingRows, statusRows] = await Promise.all([
    database
      .select({
        bookingId: bookings.id,
        createdAt: databaseInstant(bookings.createdAt),
        updatedAt: databaseInstant(bookings.updatedAt),
        completedAt: databaseInstant(bookings.completedAt),
      })
      .from(bookings)
      .where(inArray(bookings.id, ids)),
    database
      .select({
        bookingId: bookingStatusHistory.bookingId,
        lastStatusAt: databaseInstant(sql`MAX(${bookingStatusHistory.createdAt})`),
      })
      .from(bookingStatusHistory)
      .where(inArray(bookingStatusHistory.bookingId, ids))
      .groupBy(bookingStatusHistory.bookingId),
  ]);

  const lastStatusByBooking = new Map(
    statusRows.map((row) => [row.bookingId, row.lastStatusAt]),
  );

  return bookingRows.map((row) => ({
    bookingId: row.bookingId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    completedAt: row.completedAt,
    lastStatusAt: lastStatusByBooking.get(row.bookingId) ?? null,
  }));
}
