import { AppError } from '../../lib/AppError.js';
import type { BookingSlot } from './booking-availability.js';
import { pool } from '../../lib/db.js';
import { bindExistingDatabase } from '../../db/bind-existing.js';
import {
  finalizeBookingCode,
  transactionalBookingCode,
} from '../../services/booking-code.service.js';
import {
  acquireCapacityLock,
  expireExpiredAwaitingBookings,
  capacityBoard,
  isLockConflict,
  releaseCapacityConnection,
} from './booking-availability.js';
import type { RowDataPacket, ResultSetHeader } from 'mysql2';

export const PLATFORM_FEE = 5000;

export interface CreateBookingInput {
  customerId: number;
  serviceId: number;
  addressId: number;
  date: string;
  time: BookingSlot;
  notes: string;
  promo?: { id: number; discountAmount: number; perCustomerLimit: number } | null;
}

export class BookingConflictError extends Error {
  constructor(
    public readonly reason: 'SLOT_FULL' | 'DUPLICATE' | 'BUSY' | 'PROMO_LIMIT' | 'PROMO_UNAVAILABLE',
  ) {
    super(reason);
  }
}

// Slot capacity and duplicate requests are checked inside one transaction so two
// concurrent submissions cannot both pass the availability check.
export async function createBooking(input: CreateBookingInput): Promise<{
  id: number;
  code: string;
  reused?: boolean;
}> {
  // One lock also covers durations that cross midnight and different start slots.
  const connection = await pool.getConnection();
  let locked = false;
  try {
    if (!(await acquireCapacityLock(connection))) throw new BookingConflictError('BUSY');
    locked = true;

    await connection.beginTransaction();

    const [customer] = await connection.execute<RowDataPacket[]>(
      "SELECT id FROM users WHERE id = ? AND role = 'customer' AND archived_at IS NULL FOR UPDATE",
      [input.customerId],
    );
    if (!customer.length) throw new AppError(404, 'Pelanggan tidak ditemukan.');
    await expireExpiredAwaitingBookings(connection);

    const [existing] = await connection.execute<RowDataPacket[]>(
      `SELECT id, booking_code AS code, status, address_id AS addressId,
          COALESCE(customer_notes, '') AS notes, promo_id AS promoId FROM bookings
       WHERE customer_id = ? AND service_id = ? AND scheduled_date = ? AND scheduled_start_time = ?
         AND status NOT IN ('cancelled', 'rescheduled')`,
      [input.customerId, input.serviceId, input.date, `${input.time}:00`],
    );
    if (existing.length > 0) {
      const match = existing[0];
      const sameBooking =
        match &&
        match.status === 'awaiting_payment' &&
        Number(match.addressId) === input.addressId &&
        String(match.notes ?? '').trim() === (input.notes || '').trim() &&
        (match.promoId === null ? null : Number(match.promoId)) ===
          (input.promo?.id ?? null);
      if (sameBooking) {
        await connection.commit();
        return { id: Number(match.id), code: String(match.code), reused: true };
      }
      await connection.rollback();
      throw new BookingConflictError('DUPLICATE');
    }

    const [serviceRows] = await connection.execute<RowDataPacket[]>(
      'SELECT price, duration_minutes FROM services WHERE id = ? AND is_active = TRUE LIMIT 1 FOR SHARE',
      [input.serviceId],
    );
    const serviceRow = serviceRows[0];
    if (!serviceRow) {
      await connection.rollback();
      throw new Error('SERVICE_NOT_BOOKABLE');
    }
    const price = Number(serviceRow.price);
    const durationMinutes = Number(serviceRow.duration_minutes);
    const { usage, capacity } = await capacityBoard(connection, input.date, durationMinutes);
    if (usage[input.time] >= capacity) throw new BookingConflictError('SLOT_FULL');
    const discount = Math.min(
      Math.max(0, Math.round(input.promo?.discountAmount ?? 0)),
      price,
    );

    if (input.promo) {
      const [availablePromos] = await connection.execute<RowDataPacket[]>(
        `SELECT id FROM promos
         WHERE id = ? AND is_active = TRUE AND archived_at IS NULL
           AND starts_at < DATE(UTC_TIMESTAMP() + INTERVAL 7 HOUR) + INTERVAL 1 DAY
           AND ends_at >= DATE(UTC_TIMESTAMP() + INTERVAL 7 HOUR)
         FOR UPDATE`,
        [input.promo.id],
      );
      if (!availablePromos.length)
        throw new BookingConflictError('PROMO_UNAVAILABLE');
      const [usageRows] = await connection.execute<RowDataPacket[]>(
        `SELECT COUNT(*) AS total FROM promo_usages
         WHERE promo_id = ? AND user_id = ? AND status IN ('reserved', 'redeemed')`,
        [input.promo.id, input.customerId],
      );
      if (Number(usageRows[0]?.total ?? 0) >= input.promo.perCustomerLimit) {
        await connection.rollback();
        throw new BookingConflictError('PROMO_LIMIT');
      }
    }

    const [addressRows] = await connection.execute<RowDataPacket[]>(
      'SELECT id FROM addresses WHERE id = ? AND user_id = ? AND archived_at IS NULL LIMIT 1 FOR UPDATE',
      [input.addressId, input.customerId],
    );
    if (!addressRows[0]) {
      await connection.rollback();
      throw new Error('ADDRESS_NOT_OWNED');
    }

    const code = transactionalBookingCode();
    const [result] = await connection.execute<ResultSetHeader>(
      `INSERT INTO bookings
         (booking_code, customer_id, service_id, address_id, promo_id, scheduled_date,
          scheduled_start_time, customer_notes, service_price, service_duration_minutes,
          platform_fee, discount_amount, total_amount, status, hold_until)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_payment',
         DATE_ADD(NOW(), INTERVAL 15 MINUTE))`,
      [
        code,
        input.customerId,
        input.serviceId,
        input.addressId,
        input.promo?.id ?? null,
        input.date,
        `${input.time}:00`,
        input.notes || null,
        price,
        durationMinutes,
        PLATFORM_FEE,
        discount,
        price + PLATFORM_FEE - discount,
      ],
    );
    const finalCode = await finalizeBookingCode(
      bindExistingDatabase(connection),
      Number(result.insertId),
    );

    if (input.promo) {
      await connection.execute(
        `INSERT INTO promo_usages (promo_id, booking_id, user_id, discount_amount)
         VALUES (?, ?, ?, ?)`,
        [input.promo.id, result.insertId, input.customerId, discount],
      );
      await connection.execute(
        'UPDATE promos SET used_count = used_count + 1 WHERE id = ?',
        [input.promo.id],
      );
    }

    await connection.commit();
    return { id: Number(result.insertId), code: finalCode };
  } catch (error) {
    try {
      await connection.rollback();
    } catch {
      // rollback after an explicit rollback is a no-op
    }
    if (isLockConflict(error)) throw new BookingConflictError('BUSY');
    throw error;
  } finally {
    await releaseCapacityConnection(connection, locked);
  }
}
