import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BOOKING_CAPACITY_LOCK_NAME,
  BOOKING_CAPACITY_LOCK_TIMEOUT_SECONDS,
} from '../src/types/booking-capacity-lock.js';

const db = vi.hoisted(() => ({ execute: vi.fn(), query: vi.fn(), getConnection: vi.fn() }));
vi.mock('../src/lib/db.js', () => ({ pool: db }));
import {
  addDays,
  BookingConflictError,
  createBooking,
  listAvailability,
  rescheduleCustomerBooking,
} from '../src/modules/booking/booking.model.js';

const date = addDays(
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(
    new Date(),
  ),
  1,
);
const input = {
  customerId: 10,
  serviceId: 2,
  addressId: 5,
  date,
  time: '10:00' as const,
  notes: '',
};
type Reservation = {
  id: number;
  customerId: number;
  serviceId: number;
  date: string;
  start: number;
  duration: number;
};

function ambilSql(target: unknown): string {
  if (typeof target === 'string') return target;
  if (typeof target === 'object' && target !== null && 'sql' in target) {
    const nilai = (target as { sql?: unknown }).sql;
    return typeof nilai === 'string' ? nilai : '';
  }
  return '';
}

function intervalsFor(args: unknown[]) {
  const [requestedDate, excluded, latestEnd] = args;
  return bookings
    .filter((b) => b.id !== excluded)
    .map((b) => ({
      ...b,
      start:
        (Date.parse(b.date) - Date.parse(String(requestedDate))) / 60000 +
        b.start,
    }))
    .filter((b) => b.start < Number(latestEnd) && b.start + b.duration > 0);
}
let bookings: Reservation[];
let capacity: number;
let unlock: (() => void) | undefined;
let tail: Promise<void>;
let connections: FakeConnection[];

// Transport sintetis: createBooking masih memakai jalur raw driver, sedangkan
// availability adapter memakai Drizzle builder di atas koneksi yang sama.
class FakeConnection {
  active = false;
  private releaseLock: (() => void) | undefined;

  beginTransaction = vi.fn(async () => {
    this.active = true;
  });
  commit = vi.fn(async () => {
    this.active = false;
  });
  rollback = vi.fn(async () => {
    this.active = false;
  });
  release = vi.fn();
  destroy = vi.fn(() => this.releaseLock?.());

  // Jalur Drizzle memakai rowsAsArray dan membaca `[rows, fields]`; baris
  // dikembalikan sebagai array nilai sesuai urutan kolom select.
  async query(target: unknown, values?: unknown): Promise<unknown[]> {
    return [await this.rowsFor(target, values), []];
  }

  private async rowsFor(target: unknown, values?: unknown): Promise<unknown[][]> {
    const sql = ambilSql(target);
    const params = Array.isArray(values) ? values : [];

    if (/GET_LOCK/i.test(sql)) {
      expect(params).toEqual([
        BOOKING_CAPACITY_LOCK_NAME,
        BOOKING_CAPACITY_LOCK_TIMEOUT_SECONDS,
      ]);
      const previous = tail;
      this.releaseLock = undefined;
      tail = new Promise<void>((resolve) => {
        this.releaseLock = resolve;
      });
      await previous;
      unlock = this.releaseLock;
      return [[1]];
    }
    if (/RELEASE_LOCK/i.test(sql)) {
      expect(this.active).toBe(false);
      this.releaseLock?.();
      return [[1]];
    }
    if (/hold_until/i.test(sql)) return [];
    if (/TIME_FORMAT/i.test(sql)) {
      expect(sql).toContain('service_id');
      const [customerId, serviceId, requestedDate] = params as [number, number, string];
      return bookings
        .filter(
          (b) =>
            b.customerId === customerId &&
            b.serviceId === serviceId &&
            b.date === requestedDate,
        )
        .map((b) => [`${String(b.start / 60).padStart(2, '0')}:00`]);
    }
    if (/TIMESTAMPDIFF/i.test(sql)) {
      expect(sql).toContain('not in');
      expect(sql).not.toContain('hold_until');
      const requestedDate = String(params[0]);
      const numbers = params.filter((p): p is number => typeof p === 'number');
      const [excluded, latestEnd] = numbers;
      expect(latestEnd).toBe(1080);
      return intervalsFor([requestedDate, excluded, latestEnd]).map((b) => [
        b.start,
        b.duration,
      ]);
    }
    if (/from `services`/i.test(sql)) return [[1, 120]];
    if (/from `cleaners`/i.test(sql)) return [[capacity]];
    return [];
  }

  async execute(sql: string, args: unknown[] = []): Promise<unknown[]> {
    if (sql.includes('FROM users')) return [[{ id: args[0] }]];
    if (sql.includes('LEFT JOIN cleaner_assignments'))
      return [
        [
          {
            status: 'confirmed',
            serviceId: 2,
            duration: 120,
            date,
            time: '08:00',
            assignmentId: null,
          },
        ],
      ];
    if (sql.includes('FROM bookings') && sql.includes('customer_id = ?')) {
      expect(sql).toContain('service_id = ?');
      const [customerId, serviceId, requestedDate, time, excluded] = args;
      const start = Number(String(time).slice(0, 2)) * 60;
      return [
        bookings.filter(
          (b) =>
            b.customerId === customerId &&
            b.serviceId === serviceId &&
            b.date === requestedDate &&
            b.start === start &&
            b.id !== excluded,
        ),
      ];
    }
    if (sql.includes('FROM services'))
      return [[{ id: 2, price: 100000, duration_minutes: 120 }]];
    if (sql.includes('FROM cleaners')) return [[{ total: capacity }]];
    if (sql.includes('FROM addresses')) return [[{ id: 5 }]];
    if (sql.includes('INSERT INTO bookings')) {
      expect(sql).toContain("'awaiting_payment'");
      const id = bookings.length + 1;
      bookings.push({
        id,
        customerId: Number(args[1]),
        serviceId: Number(args[2]),
        date: String(args[5]),
        start: Number(String(args[6]).slice(0, 2)) * 60,
        duration: Number(args[9]),
      });
      return [{ insertId: id }];
    }
    return [[]];
  }
}

beforeEach(() => {
  bookings = [];
  capacity = 2;
  tail = Promise.resolve();
  unlock = undefined;
  connections = [];
  db.getConnection.mockReset().mockImplementation(async () => {
    const conn = new FakeConnection();
    connections.push(conn);
    return conn;
  });
  const poolConnection = new FakeConnection();
  db.query
    .mockReset()
    .mockImplementation((target: unknown, values?: unknown) =>
      poolConnection.query(target, values),
    );
  db.execute.mockReset();
});

function reserve(
  start: number,
  duration: number,
  serviceId = 1,
  customerId = 10,
  bookingDate = date,
) {
  bookings.push({
    id: bookings.length + 1,
    customerId,
    serviceId,
    date: bookingDate,
    start,
    duration,
  });
}

describe('booking duration capacity', () => {
  it('reserves 11:00 on one future date and keeps the next date independent', async () => {
    capacity = 1;
    const date13 = addDays(date, 1);
    const date14 = addDays(date, 2);
    reserve(660, 120, 2, 99, date13);
    const day13 = await listAvailability(date13, 2, 10);
    expect(day13.slots.find((s) => s.time === '11:00')).toMatchObject({
      available: false,
      reason: 'Slot sudah penuh.',
    });
    const day14 = await listAvailability(date14, 2, 10);
    expect(day14.slots.find((s) => s.time === '11:00')).toMatchObject({
      available: true,
    });
    await expect(
      createBooking({ ...input, date: date14, time: '11:00' }),
    ).resolves.toHaveProperty('id');
  });

  it('allows different services for the same customer/date/time, rejects same-service duplicates', async () => {
    reserve(600, 120);
    await expect(createBooking(input)).resolves.toHaveProperty('id');
    await expect(createBooking(input)).rejects.toMatchObject({
      reason: 'DUPLICATE',
    });
    expect(bookings).toHaveLength(2);
  });

  it('hides only the signed-in customer same-service start while capacity remains', async () => {
    capacity = 3;
    reserve(600, 120, 2);
    const own = await listAvailability(date, 2, 10);
    expect(own.slots.find((s) => s.time === '10:00')).toMatchObject({
      available: false,
      reason: 'Anda sudah memesan layanan pada slot ini.',
    });
    expect(own.slots.find((s) => s.time === '11:00')?.available).toBe(true);
    expect(
      (await listAvailability(date, 1, 10)).slots.find(
        (s) => s.time === '10:00',
      )?.available,
    ).toBe(true);
    expect(
      (await listAvailability(date, 2, 11)).slots.find(
        (s) => s.time === '10:00',
      )?.available,
    ).toBe(true);
    expect(
      (await listAvailability(date, 2)).slots.find((s) => s.time === '10:00')
        ?.available,
    ).toBe(true);
  });

  it('still rejects different-service requests when overlapping duration exhausts cleaners', async () => {
    capacity = 1;
    reserve(660, 120, 1);
    expect(
      (await listAvailability(date, 2, 10)).slots.find(
        (s) => s.time === '10:00',
      ),
    ).toMatchObject({
      available: false,
      reason: 'Slot sudah penuh.',
    });
    await expect(createBooking(input)).rejects.toMatchObject({
      reason: 'SLOT_FULL',
    });
    expect(bookings).toHaveLength(1);
  });

  it('serializes different start slots so overlapping parallel requests cannot exceed capacity', async () => {
    capacity = 1;
    const results = await Promise.allSettled([
      createBooking(input),
      createBooking({ ...input, time: '11:00', serviceId: 3 }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failed = results.find((r) => r.status === 'rejected');
    expect(failed?.status === 'rejected' && failed.reason).toBeInstanceOf(
      BookingConflictError,
    );
    expect(failed?.status === 'rejected' && failed.reason.reason).toBe(
      'SLOT_FULL',
    );
    for (const conn of connections) expect(conn.release).toHaveBeenCalledOnce();
  });

  it('checks peak simultaneous usage, not the count of all intersecting bookings', async () => {
    reserve(600, 60);
    reserve(660, 60);
    await expect(createBooking(input)).resolves.toHaveProperty('id');
  });

  it('uses duration for every displayed start slot and permits touching endpoints', async () => {
    capacity = 1;
    reserve(660, 120);
    const board = await listAvailability(date, 2);
    expect(board.slots.find((s) => s.time === '09:00')?.available).toBe(true);
    expect(board.slots.find((s) => s.time === '10:00')?.available).toBe(false);
    expect(board.slots.find((s) => s.time === '12:00')?.available).toBe(false);
    expect(board.slots.find((s) => s.time === '13:00')?.available).toBe(true);
  });

  it('includes previous-day intervals returned by SQL and fails closed with zero cleaners', async () => {
    capacity = 1;
    reserve(-480, 1080);
    expect((await listAvailability(date, 2)).slots[0]?.available).toBe(false);
    capacity = 0;
    bookings = [];
    expect(
      (await listAvailability(date, 2)).slots.every((s) => !s.available),
    ).toBe(true);
    await expect(createBooking(input)).rejects.toMatchObject({
      reason: 'SLOT_FULL',
    });
    expect(connections[0]?.rollback).toHaveBeenCalled();
  });

  it('reschedules different services together but checks duration and excludes its own reservation', async () => {
    reserve(480, 120, 2);
    reserve(600, 120, 1);
    await expect(
      rescheduleCustomerBooking(10, 1, date, '10:00'),
    ).resolves.toEqual({ ok: true });
    reserve(660, 120, 3, 11);
    await expect(
      rescheduleCustomerBooking(10, 1, date, '10:00'),
    ).resolves.toEqual({ ok: false, reason: 'SLOT_FULL' });
    reserve(600, 60, 2);
    await expect(
      rescheduleCustomerBooking(10, 1, date, '10:00'),
    ).resolves.toEqual({ ok: false, reason: 'DUPLICATE' });
  });

  it('destroys rather than pools a session when releasing its named lock fails', async () => {
    const conn = new FakeConnection();
    const asli = conn.query.bind(conn);
    vi.spyOn(conn, 'query').mockImplementation(async (target, values) => {
      if (/RELEASE_LOCK/i.test(ambilSql(target))) throw new Error('connection lost');
      return asli(target, values);
    });
    db.getConnection.mockResolvedValue(conn);
    await createBooking(input);
    expect(conn.destroy).toHaveBeenCalledOnce();
    expect(conn.release).not.toHaveBeenCalled();
    unlock?.();
  });
});
