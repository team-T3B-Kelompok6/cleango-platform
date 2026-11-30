import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FieldPacket } from 'mysql2';
import { PoolConnection } from 'mysql2/promise';

type Call = { sql: string; params: unknown[] };

const sqlText = (target: unknown): string => {
  if (typeof target === 'string') return target;
  if (target && typeof target === 'object' && 'sql' in target) {
    const value = (target as { sql?: unknown }).sql;
    return typeof value === 'string' ? value : '';
  }
  return '';
};

const poolState = vi.hoisted(() => ({
  connection: null as unknown,
  query: vi.fn(async (_target?: unknown, _values?: unknown): Promise<[Record<string, unknown>[], FieldPacket[]]> => [[], []]),
}));

vi.mock('../src/lib/db.js', () => ({
  pool: {
    getConnection: async () => poolState.connection,
    query: poolState.query,
  },
}));

vi.mock('../src/config/database.js', async () => {
  const { drizzle } = await import('drizzle-orm/mysql2');
  const transport = { query: async () => [[], []], execute: async () => [[], []] };
  const database = drizzle(transport as never);
  return { database, db: database, closeDatabase: async () => {} };
});

import {
  createBooking,
  BookingConflictError,
} from '../src/modules/booking/booking-create.js';
import { insertBooking } from '../src/modules/order/order-write.js';
import {
  persistentBookingCode,
  transactionalBookingCode,
} from '../src/services/booking-code.service.js';

interface ConnectionOptions {
  existing?: Record<string, unknown>[];
  insertId?: number;
  failFinalization?: boolean;
}

class FakeCoreConnection extends EventEmitter {
  calls: Call[] = [];
  beginCount = 0;
  commitCount = 0;
  rollbackCount = 0;
  releaseCount = 0;
  destroyCount = 0;

  constructor(private readonly options: ConnectionOptions = {}) {
    super();
  }

  private sqlOf(target: unknown): string {
    return sqlText(target);
  }

  private paramsOf(target: unknown, values: unknown): unknown[] {
    if (Array.isArray(values)) return values;
    if (target && typeof target === 'object') {
      const record = target as Record<string, unknown>;
      if (Array.isArray(record.params)) return record.params;
      if (Array.isArray(record.values)) return record.values;
    }
    return [];
  }

  private run(target: unknown, values?: unknown): Promise<[unknown, FieldPacket[]]> {
    const sql = this.sqlOf(target);
    this.calls.push({ sql, params: this.paramsOf(target, values) });
    // Drizzle select builder membaca rows sebagai array-of-arrays lalu memetakan
    // nama field (mis. `ok`); bentuk [[1]] menghasilkan { ok: 1 }.
    if (/GET_LOCK/i.test(sql)) return Promise.resolve([[[1]], []]);
    if (/RELEASE_LOCK/i.test(sql)) return Promise.resolve([[[1]], []]);
    if (/FROM users/.test(sql)) return Promise.resolve([[{ id: 1 }], []]);
    if (/SELECT id, booking_code/.test(sql)) {
      return Promise.resolve([this.options.existing ?? [], []]);
    }
    if (/FROM services/.test(sql)) {
      return Promise.resolve([[{ id: 2, duration_minutes: 60, price: 100000 }], []]);
    }
    if (/FROM addresses/.test(sql)) return Promise.resolve([[{ id: 9 }], []]);
    if (/from `cleaners`/i.test(sql)) return Promise.resolve([[[2]], []]);
    if (/TIMESTAMPDIFF/i.test(sql)) return Promise.resolve([[], []]);
    if (/INSERT INTO bookings/.test(sql)) {
      return Promise.resolve([{ insertId: this.options.insertId ?? 42, affectedRows: 1 }, []]);
    }
    if (/hold_until/i.test(sql)) return Promise.resolve([[], []]);
    if (/update `bookings`/i.test(sql)) {
      if (this.options.failFinalization) return Promise.reject(new Error('booking code update failed'));
      return Promise.resolve([{ affectedRows: 1 }, []]);
    }

    return Promise.resolve([[], []]);
  }

  query(target: unknown, values?: unknown) {
    return this.run(target, values);
  }

  execute(target: unknown, values?: unknown) {
    return this.run(target, values);
  }

  beginTransaction() {
    this.beginCount += 1;
    return Promise.resolve();
  }

  commit() {
    this.commitCount += 1;
    return Promise.resolve();
  }

  rollback() {
    this.rollbackCount += 1;
    return Promise.resolve();
  }

  release() {
    this.releaseCount += 1;
  }

  destroy() {
    this.destroyCount += 1;
  }
}

class FakePoolConnection extends PoolConnection {
  private readonly core: FakeCoreConnection;

  constructor(core: FakeCoreConnection) {
    super();
    this.core = core;
    Object.defineProperty(this, 'connection', {
      value: core,
      configurable: true,
      writable: true,
    });
  }

  query(target: unknown, values?: unknown) {
    return this.core.query(target, values);
  }

  execute(target: unknown, values?: unknown) {
    return this.core.execute(target, values);
  }

  beginTransaction() {
    return this.core.beginTransaction();
  }

  commit() {
    return this.core.commit();
  }

  rollback() {
    return this.core.rollback();
  }

  release() {
    this.core.release();
  }

  destroy() {
    this.core.destroy();
  }
}

function makeConnection(options: ConnectionOptions = {}) {
  const core = new FakeCoreConnection(options);
  return { core, connection: new FakePoolConnection(core) };
}

function futureDate(daysAhead = 3): string {
  const date = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

const BOOKING_DATE = futureDate();

function orderRow(id: number): Record<string, unknown> {
  return {
    id,
    customerId: 1,
    customer: 'Pelanggan',
    address: 'Jalan QA',
    latitude: null,
    longitude: null,
    service: 'Basic',
    price: 100000,
    date: BOOKING_DATE,
    time: '10:00',
    staffNames: '',
    databaseStatus: 'confirmed',
    paymentStatus: null,
    notes: 'catatan',
  };
}

const customerInput = {
  customerId: 1,
  serviceId: 2,
  addressId: 9,
  date: BOOKING_DATE,
  time: '10:00' as const,
  notes: 'besok',
  promo: null,
};

beforeEach(() => {
  poolState.query.mockReset();
  poolState.query.mockResolvedValue([[], []]);
});

describe('urutan kode booking', () => {
  it('menurunkan kode persisten dari insertId dan placeholder hanya untuk transaksi', () => {
    expect(persistentBookingCode(7)).toBe('CG-000007');
    expect(persistentBookingCode(42)).toBe('CG-000042');
    expect(persistentBookingCode(1234567)).toBe('CG-1234567');

    const first = transactionalBookingCode();
    const second = transactionalBookingCode();
    expect(first).toMatch(/^CG-TMP-[0-9a-f]{12}$/);
    expect(second).toMatch(/^CG-TMP-[0-9a-f]{12}$/);
    expect(first).not.toBe(second);
  });

  it('createBooking customer: placeholder masuk INSERT lalu diganti CG-id di lease yang sama tanpa notifikasi sebelum metode dipilih', async () => {
    const { core, connection } = makeConnection({ insertId: 42 });
    poolState.connection = connection;

    const result = await createBooking(customerInput);

    expect(result).toEqual({ id: 42, code: 'CG-000042' });
    const insert = core.calls.find((call) => call.sql.includes('INSERT INTO bookings'))!;
    expect(String(insert.params[0])).toMatch(/^CG-TMP-/);

    const update = core.calls.find((call) => /update `bookings`/i.test(call.sql))!;
    expect(update.sql).toContain('`booking_code` = ?');
    expect(update.params).toContain('CG-000042');
    expect(update.params).toContain(42);

    expect(core.calls.some((call) => /insert into notifications/i.test(call.sql))).toBe(false);

    expect(core.commitCount).toBe(1);
    expect(core.rollbackCount).toBe(0);
    expect(core.releaseCount).toBe(1);
  });

  it('reuse existing tetap memakai kode lama tanpa INSERT, update, atau notifikasi', async () => {
    const { core, connection } = makeConnection({
      existing: [{
        id: 9,
        code: 'CG-000009',
        status: 'awaiting_payment',
        addressId: 9,
        notes: 'catatan',
        promoId: null,
      }],
    });
    poolState.connection = connection;

    const result = await createBooking({ ...customerInput, notes: 'catatan' });

    expect(result).toEqual({ id: 9, code: 'CG-000009', reused: true });
    expect(core.calls.some((call) => call.sql.includes('INSERT INTO bookings'))).toBe(false);
    expect(core.calls.some((call) => call.sql.includes('INSERT INTO notifications'))).toBe(false);
    expect(core.calls.some((call) => /update `bookings`/i.test(call.sql))).toBe(false);
    expect(core.commitCount).toBe(1);
  });

  it('insertBooking admin memakai placeholder lalu kode final dari insertId yang sama', async () => {
    const { core, connection } = makeConnection({ insertId: 7 });
    poolState.connection = connection;
    poolState.query.mockImplementation(async (target: unknown) => {
      const sql = sqlText(target);
      if (/FROM addresses/.test(sql)) return [[{ id: 9 }], []];
      if (/FROM bookings/.test(sql)) return [[orderRow(7)], []];
      return [[], []];
    });

    const order = await insertBooking({
      customerId: 1,
      customerName: 'Pelanggan',
      serviceName: 'Basic',
      date: BOOKING_DATE,
      time: '10:00',
      price: 100000,
      status: 'Menunggu Assign',
      notes: 'catatan',
    });

    expect(order).toMatchObject({ id: '7', status: 'Menunggu Assign', customer: 'Pelanggan' });
    const insert = core.calls.find((call) => call.sql.includes('INSERT INTO bookings'))!;
    expect(String(insert.params[0])).toMatch(/^CG-TMP-/);
    const update = core.calls.find((call) => /update `bookings`/i.test(call.sql))!;
    expect(update.params).toContain('CG-000007');
    expect(update.params).toContain(7);
    expect(core.commitCount).toBe(1);
    expect(core.releaseCount).toBe(1);
  });

  it('duplicate memicu rollback tanpa INSERT atau penulisan kode', async () => {
    const { core, connection } = makeConnection({
      existing: [{
        id: 9,
        code: 'CG-000009',
        status: 'awaiting_payment',
        addressId: 1,
        notes: '',
        promoId: null,
      }],
    });
    poolState.connection = connection;

    await expect(
      createBooking({ ...customerInput, notes: 'lain' }),
    ).rejects.toBeInstanceOf(BookingConflictError);

    expect(core.rollbackCount).toBeGreaterThanOrEqual(1);
    expect(core.commitCount).toBe(0);
    expect(core.calls.some((call) => call.sql.includes('INSERT INTO bookings'))).toBe(false);
    expect(core.calls.some((call) => /update `bookings`/i.test(call.sql))).toBe(false);
  });

  it('acquireCapacityLock memakai lease koneksi Drizzle dan mengembalikan true', async () => {
    const { connection } = makeConnection();
    const { acquireCapacityLock } = await import('../src/modules/booking/booking-availability.js');
    await expect(acquireCapacityLock(connection)).resolves.toBe(true);
  });

  it('rollback sesudah INSERT membatalkan kode sementara; insertId boleh lompat', async () => {
    const { core, connection } = makeConnection({ insertId: 99, failFinalization: true });
    poolState.connection = connection;

    await expect(createBooking(customerInput)).rejects.toMatchObject({ cause: expect.objectContaining({ message: 'booking code update failed' }) });

    expect(core.calls.some((call) => call.params.includes('CG-000099'))).toBe(true);
    expect(core.rollbackCount).toBe(1);
    expect(core.commitCount).toBe(0);
  });
});
