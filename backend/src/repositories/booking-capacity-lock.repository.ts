import { sql } from 'drizzle-orm';
import {
  BOOKING_CAPACITY_LOCK_NAME,
  BOOKING_CAPACITY_LOCK_TIMEOUT_SECONDS,
} from '../types/booking-capacity-lock.js';
import type { LeasedDatabase } from '../types/connection-lease.js';

export async function acquireBookingCapacityLock(db: LeasedDatabase): Promise<boolean> {
  const rows = await db
    .select({
      ok: sql<number>`GET_LOCK(${BOOKING_CAPACITY_LOCK_NAME}, ${BOOKING_CAPACITY_LOCK_TIMEOUT_SECONDS})`,
    })
    .from(sql`dual`);
  return Number(rows[0]?.ok ?? 0) === 1;
}

export async function releaseBookingCapacityLock(db: LeasedDatabase): Promise<boolean> {
  const rows = await db
    .select({ ok: sql<number>`RELEASE_LOCK(${BOOKING_CAPACITY_LOCK_NAME})` })
    .from(sql`dual`);
  return Number(rows[0]?.ok ?? 0) === 1;
}
