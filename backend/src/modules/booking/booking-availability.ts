import type { Pool, PoolConnection } from 'mysql2/promise';
import { pool } from '../../lib/db.js';
import { bindExistingDatabase } from '../../db/bind-existing.js';
import { createBookingAvailabilityRepository } from '../../repositories/booking-availability.repository.js';
import {
  createBookingAvailabilityService,
  isLockConflict,
} from '../../services/booking-availability.service.js';
import {
  acquireBookingCapacityLock,
  releaseBookingCapacityLock,
} from '../../repositories/booking-capacity-lock.repository.js';

export {
  BOOKING_SLOTS,
  BOOKING_MAX_DAYS_AHEAD,
  BOOKING_MIN_LEAD_MINUTES,
  addDays,
  isValidSlot,
  validateBookingDate,
  slotStartMinutes,
  isSlotLeadTimePassed,
  isLockConflict,
} from '../../services/booking-availability.service.js';
import type { BookingSlot } from '../../services/booking-availability.service.js';
export type {
  BookingSlot,
  DateIssue,
  SlotAvailability,
} from '../../services/booking-availability.service.js';

// Aturan bisnis dan query tetap di service/repository existing; modul ini hanya
// menerjemahkan sumber koneksi caller ke Drizzle dan menjaga signature lama.
function availabilityService(source: Pool | PoolConnection) {
  return createBookingAvailabilityService(
    createBookingAvailabilityRepository(bindExistingDatabase(source)),
  );
}

export async function acquireCapacityLock(connection: PoolConnection): Promise<boolean> {
  return acquireBookingCapacityLock(bindExistingDatabase(connection));
}

export async function slotUsage(
  isoDate: string,
): Promise<Record<BookingSlot, number>> {
  return availabilityService(pool).slotUsage(isoDate);
}

export async function expireExpiredAwaitingBookings(
  db: Pool | PoolConnection = pool,
): Promise<number> {
  return availabilityService(db).expireExpiredAwaitingBookings();
}

export async function capacityBoard(
  db: Pool | PoolConnection,
  date: string,
  duration: number,
  excludeId = 0,
) {
  return availabilityService(db).capacityBoard(date, duration, excludeId);
}

export async function listAvailability(
  isoDate: string,
  serviceId?: number | null,
  customerId?: number,
) {
  return availabilityService(pool).listAvailability(isoDate, serviceId, customerId);
}

export async function releaseCapacityConnection(connection: PoolConnection, locked: boolean) {
  if (locked) {
    let released = false;
    try {
      released = await releaseBookingCapacityLock(bindExistingDatabase(connection));
    } catch {
      released = false;
    }
    // Status lock sesudah kegagalan release tidak diketahui; jangan kembalikan
    // koneksi yang masih memegang lock advisory ke pool.
    if (!released) {
      connection.destroy();
      return;
    }
  }
  connection.release();
}
