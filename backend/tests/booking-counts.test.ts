import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type QueryObject = { sql: string; rowsAsArray?: boolean };

// Transport together: legacy string SQL dan object query Drizzle {sql, rowsAsArray}.
const transport = vi.hoisted(() => {
  let sqlite: DatabaseSync | undefined;

  const bind = (value: unknown): SQLInputValue => {
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'bigint'
    ) {
      return value;
    }
    if (ArrayBuffer.isView(value)) return value;
    throw new TypeError(`parameter SQLite tidak didukung: ${typeof value}`);
  };
  const bindAll = (values: unknown[] = []) => values.map(bind);
  const isWrite = (sql: string) => /^\s*(insert|update|delete)\b/i.test(sql);
  const sqlOf = (input: string | QueryObject) =>
    typeof input === 'string' ? input : String(input?.sql ?? '');
  const connection = (): DatabaseSync => {
    if (!sqlite) throw new Error('transport SQLite belum diinisialisasi');
    return sqlite;
  };

  function runWrite(sql: string, values: unknown[]) {
    const info = connection().prepare(sql).run(...bindAll(values));
    return [
      { insertId: Number(info.lastInsertRowid), affectedRows: Number(info.changes) },
      [],
    ];
  }

  function query(input: string | QueryObject, values: unknown[] = []) {
    const sql = sqlOf(input);
    if (isWrite(sql)) return runWrite(sql, values);
    const rows = connection().prepare(sql).all(...bindAll(values));
    if (typeof input !== 'string' && input.rowsAsArray) {
      return [rows.map((row) => Object.values(row)), []];
    }
    return [rows, []];
  }

  function execute(input: string | QueryObject, values: unknown[] = []) {
    const sql = sqlOf(input);
    if (isWrite(sql)) return runWrite(sql, values);
    return [connection().prepare(sql).all(...bindAll(values)), []];
  }

  return {
    use(db: DatabaseSync) {
      sqlite = db;
    },
    query,
    execute,
  };
});

vi.mock('../src/lib/db.js', () => ({
  pool: { query: transport.query, execute: transport.execute },
}));

vi.mock('../src/config/database.js', async () => {
  const { drizzle } = await import('drizzle-orm/mysql2');
  return { database: drizzle(transport), closeDatabase: async () => {} };
});

import { findCustomer, listCustomers } from '../src/modules/customer/customer.model.js';
import { getReportSummary } from '../src/modules/report/report.model.js';

let db: DatabaseSync;
beforeEach(() => {
  vi.resetAllMocks();
  db = new DatabaseSync(':memory:');
  transport.use(db);
  db.exec(`
    CREATE TABLE users (id INTEGER, name TEXT, email TEXT, phone TEXT, is_active INTEGER, created_at TEXT, role TEXT, archived_at TEXT);
    CREATE TABLE addresses (user_id INTEGER, street_address TEXT, city TEXT, is_primary INTEGER, archived_at TEXT);
    CREATE TABLE bookings (id INTEGER, customer_id INTEGER, total_amount INTEGER, status TEXT, scheduled_date TEXT, completed_at TEXT);
    CREATE TABLE payments (id INTEGER PRIMARY KEY, booking_id INTEGER UNIQUE, method TEXT, status TEXT, amount INTEGER, paid_at TEXT);
    CREATE TABLE reviews (booking_id INTEGER, rating INTEGER, created_at TEXT);
    INSERT INTO users VALUES (1, 'Customer', 'test@example.invalid', NULL, 1, '2026-11-01 00:00:00', 'customer', NULL);
    INSERT INTO bookings VALUES
      (1, 1, 100, 'awaiting_payment', '2026-11-15', NULL),
      (2, 1, 200, 'awaiting_payment', '2026-11-15', NULL),
      (3, 1, 300, 'confirmed', '2026-11-15', NULL),
      (4, 1, 400, 'assigned', '2026-11-15', NULL),
      (5, 1, 500, 'in_progress', '2026-11-15', NULL),
      (6, 1, 600, 'confirmed', '2026-11-15', NULL),
      (7, 1, 700, 'confirmed', '2026-11-15', NULL),
      (8, 1, 800, 'confirmed', '2026-11-15', NULL),
      (9, 1, 900, 'completed', '2026-11-15', '2026-11-15'),
      (10, 1, 1000, 'cancelled', '2026-11-15', NULL);
    INSERT INTO payments (booking_id, method, status, amount, paid_at) VALUES
      (2, 'qris', 'pending', 200, NULL),
      (3, 'qris', 'pending', 300, NULL),
      (4, 'qris', 'failed', 400, NULL),
      (5, 'qris', 'expired', 500, NULL),
      (6, 'qris', 'paid', 600, '2026-11-15'),
      (7, 'cash', 'pending', 700, NULL),
      (9, 'qris', 'paid', 900, '2026-11-15');
  `);
});
afterEach(() => {
  vi.unstubAllEnvs();
  db.close();
});

it('customer list and detail count only accepted bookings, retaining unpaid cash and historical admin rows', async () => {
  // Paid digital + confirmed cash + admin-created + completed + cancelled; never checkout drafts.
  expect(await listCustomers()).toMatchObject([{ orderCount: 5, totalSpent: 4000 }]);
  expect(await findCustomer(1)).toMatchObject({ orderCount: 5, totalSpent: 4000 });
  expect(await findCustomer(999)).toBeNull();
  expect(db.prepare('SELECT COUNT(*) AS total FROM bookings').get()?.total).toBe(10);
  expect(db.prepare("SELECT status FROM payments WHERE booking_id = 2").get()?.status).toBe('pending');
});

it('verified digital payment moves a stored checkout into counts once, without creating bookings or charges', async () => {
  db.exec("UPDATE bookings SET status = 'confirmed' WHERE id = 2; UPDATE payments SET status = 'paid', paid_at = '2026-11-15' WHERE booking_id = 2");
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(await findCustomer(1)).toMatchObject({ orderCount: 6, totalSpent: 4200 });
  }
  expect(db.prepare('SELECT COUNT(*) AS total FROM bookings').get()?.total).toBe(10);
  expect(db.prepare('SELECT COUNT(*) AS total FROM payments').get()?.total).toBe(7);
});

it('dashboard active counts match confirmed digital/cash/admin rows, preserving settled revenue and history', async () => {
  expect(await getReportSummary('2026-11-01', '2026-11-30')).toMatchObject({
    activeOrders: 3, completedOrders: 1, cancelledOrders: 1, paidOrders: 2, revenue: 1500,
  });
});

it('starts reports after the configured booking ID while preserving operational rows', async () => {
  vi.stubEnv('CLEANGO_REPORT_AFTER_BOOKING_ID', '10');
  db.exec("INSERT INTO reviews VALUES (9, 1, '2026-11-15')");
  expect(await getReportSummary('2026-11-01', '2026-11-30')).toMatchObject({
    activeOrders: 0, completedOrders: 0, cancelledOrders: 0, paidOrders: 0,
    revenue: 0, averageRating: null,
  });
  expect(await findCustomer(1)).toMatchObject({ orderCount: 5 });
  db.exec(`
    INSERT INTO bookings VALUES (11, 1, 1100, 'completed', '2026-11-15', '2026-11-15');
    INSERT INTO payments (booking_id, method, status, amount, paid_at)
      VALUES (11, 'qris', 'paid', 1100, '2026-11-15');
    INSERT INTO reviews VALUES (11, 5, '2026-11-15');
  `);
  expect(await getReportSummary('2026-11-01', '2026-11-30')).toMatchObject({
    activeOrders: 0, completedOrders: 1, cancelledOrders: 0, paidOrders: 1,
    revenue: 1100, averageRating: 5,
  });
});
