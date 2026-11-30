import { leaseConnection } from '../db/connection-lease.js';
import { pool } from '../lib/db.js';
import {
  acquireBookingCapacityLock,
  releaseBookingCapacityLock,
} from '../repositories/booking-capacity-lock.repository.js';
import type { BookingCapacityLockResult } from '../types/booking-capacity-lock.js';
import type { ConnectionSource, LeasedTransaction } from '../types/connection-lease.js';

export type BookingCapacityLockCallback<T> = (tx: LeasedTransaction) => Promise<T>;

export async function withBookingCapacityLock<T>(
  work: BookingCapacityLockCallback<T>,
  source: ConnectionSource = pool,
): Promise<BookingCapacityLockResult<T>> {
  const lease = await leaseConnection(source);
  try {
    let acquired: boolean;
    try {
      acquired = await acquireBookingCapacityLock(lease.db);
    } catch (error) {
      // Status lock sesudah kegagalan acquire tidak diketahui; jangan kembalikan ke pool.
      lease.destroy();
      throw error;
    }

    if (!acquired) {
      return { ok: false, reason: 'LOCK_UNAVAILABLE' };
    }

    try {
      const value = await lease.db.transaction((tx) => work(tx));
      return { ok: true, value };
    } finally {
      let lockReleased = false;
      try {
        lockReleased = await releaseBookingCapacityLock(lease.db);
      } catch {
        lockReleased = false;
      }
      if (!lockReleased) {
        lease.destroy();
      }
    }
  } finally {
    lease.dispose();
  }
}
