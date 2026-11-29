import { beforeEach, expect, it, vi } from 'vitest';
const db = vi.hoisted(() => ({ query: vi.fn(), execute: vi.fn() }));
vi.mock('../src/lib/db.js', () => ({ pool: db }));
vi.mock('../src/config/database.js', async () => {
  const { drizzle } = await import('drizzle-orm/mysql2');
  const database = drizzle({ client: db as unknown as import('mysql2/promise').Pool });
  return { database, db: database };
});
import {
  findCustomerTask,
  saveStage,
  assertUsable,
} from '../src/modules/cleaner-task/cleaner-task.model.js';
beforeEach(() => {
  db.query.mockReset().mockResolvedValue([[], []]);
  db.execute.mockReset().mockResolvedValue([{}]);
});
it('rejects usable check and events on awaiting_payment booking', () => {
  expect(() => assertUsable({
    assignmentId: 7, bookingId: 9, customerId: 10, cleanerId: 3,
    orderStatus: 'awaiting_payment', linkStatus: 'active',
    linkExpiresAt: new Date(Date.now() + 10000), linkTokenEnc: null,
    updatedAt: new Date(), departedAt: null, arrivedAt: null, startedAt: null,
    completedAt: null, customerName: 'Customer', customerPhone: null,
    address: 'Test address', serviceName: 'Cleaning', serviceDurationMinutes: 60,
    staffName: 'Cleaner', orderDate: '2026-11-13', orderTime: '09:00', notes: null,
    locationSharingStartedAt: null, latitude: null, longitude: null,
    locationUpdatedAt: null, destinationLatitude: null, destinationLongitude: null,
    summary: null, reportChecked: null,
  }))
    .toThrowError(expect.objectContaining({ code: 'PAYMENT_REQUIRED', statusCode: 409 }));
});

it('enforces booking ownership inside parameterized SQL', async () => {
  expect(await findCustomerTask(10, 9)).toBeNull();
  expect(db.query).toHaveBeenCalledWith(
    expect.objectContaining({
      sql: expect.stringContaining('where (`bookings`.`customer_id` = ? and `bookings`.`id` = ?)'),
      rowsAsArray: true,
    }),
    [10, 9, 1],
  );
  expect(db.query.mock.calls[0]![0].sql).toContain(
    "TIMESTAMPDIFF(MICROSECOND, '1970-01-01 00:00:00', `cleaner_task_stages`.`location_updated_at`) DIV 1000",
  );
});

it('keeps ownership filtering when Boo looks up tracking by booking code', async () => {
  expect(await findCustomerTask(10, 'CG-000009')).toBeNull();
  expect(db.query).toHaveBeenCalledWith(
    expect.objectContaining({
      sql: expect.stringContaining('where (`bookings`.`customer_id` = ? and `bookings`.`booking_code` = ?)'),
      rowsAsArray: true,
    }),
    [10, 'CG-000009', 1],
  );
});
it.each(['en_route', 'working', 'completed'] as const)(
  'preserves the first timestamp for retried stage %s and binds every placeholder',
  async (stage) => {
    await saveStage(7, stage);
    const [sql, params] = db.execute.mock.calls[0]!;
    expect(sql).toContain('COALESCE(');
    expect(params).toEqual([7]);
    expect(sql.match(/\?/g)).toHaveLength(params.length);
  },
);
it('records arrival and start together on first work event without overwriting either on retry', async () => {
  await saveStage(7, 'working');
  const [sql, params] = db.execute.mock.calls[0]!;
  expect(sql).toContain('INSERT INTO cleaner_task_stages (assignment_id, arrived_at, started_at)');
  expect(sql).toContain('arrived_at = COALESCE(arrived_at, NOW())');
  expect(sql).toContain('started_at = COALESCE(started_at, NOW())');
  expect(sql).toContain('VALUES (?, NOW(), NOW())');
  expect(params).toEqual([7]);
  expect(sql.match(/\?/g)).toHaveLength(params.length);
});
it('binds the report and confirmation without an extra assignment parameter', async () => {
  await saveStage(7, 'completed', 'Laporan uji', true);
  const [sql, params] = db.execute.mock.calls[0]!;
  expect(params).toEqual([7, 'Laporan uji', 1]);
  expect(sql.match(/\?/g)).toHaveLength(params.length);
});
