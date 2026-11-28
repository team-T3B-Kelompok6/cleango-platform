import { eq } from 'drizzle-orm';
import { bookings } from '../models/bookings.js';
import type { LeasedDatabase } from '../types/connection-lease.js';

export async function updateBookingCode(
  db: LeasedDatabase,
  id: number,
  code: string,
): Promise<void> {
  await db.update(bookings).set({ bookingCode: code }).where(eq(bookings.id, id));
}
