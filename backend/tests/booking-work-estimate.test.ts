import { beforeEach, describe, expect, it, vi } from 'vitest';
const db = vi.hoisted(() => ({ execute: vi.fn(), query: vi.fn() }));
const customerDb = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../src/lib/db.js', () => ({ pool: db }));
// Query baca customer memakai instance config/database; transport Drizzle
// sintetis mengembalikan `[rows, fields]` tanpa DB nyata.
vi.mock('../src/config/database.js', async () => {
  const { drizzle } = await import('drizzle-orm/mysql2');
  const database = drizzle(customerDb as never);
  return { database, db: database, closeDatabase: vi.fn() };
});
import {
  BOOKING_SLOTS,
  listAvailability,
  listCustomerBookings,
  slotUsage,
} from '../src/modules/booking/booking.model.js';
import { estimateWorkCompletion } from '../src/lib/work-estimate.js';

function sqlText(target: unknown): string {
  if (typeof target === 'string') return target;
  if (typeof target === 'object' && target !== null && 'sql' in target) {
    const value = (target as { sql?: unknown }).sql;
    return typeof value === 'string' ? value : '';
  }
  return '';
}

beforeEach(() => {
  db.execute.mockReset();
  db.query.mockReset();
  customerDb.query.mockReset();
});

describe('hourly booking slot capacity after merging Putra', () => {
  it('counts the new hourly slots without dropping unused slots', async () => {
    db.query.mockResolvedValue([[
      ['09:00', '3'],
      ['11:00', 2],
      ['15:00', 1],
      ['09:30', 7],
    ], []]);

    const usage = await slotUsage('2026-11-01');

    expect(Object.keys(usage)).toEqual([...BOOKING_SLOTS]);
    expect(usage['09:00']).toBe(3);
    expect(usage['11:00']).toBe(2);
    expect(usage['15:00']).toBe(1);
    expect(usage['08:00']).toBe(0);
    expect(usage).not.toHaveProperty('09:30');
    const [target, values] = db.query.mock.calls[0]!;
    expect(sqlText(target)).toContain('not in');
    expect(values).toEqual(['2026-11-01', 'cancelled', 'rescheduled']);
  });

  it('closes a full new slot while keeping the other hourly slots open', async () => {
    // Capacity dibaca lewat ORM yang sama dengan lock, bukan execute mentah:
    // rowsAsArray + `[rows, fields]` sesuai transport mysql2.
    db.query
      .mockResolvedValueOnce([[[3]], []])
      .mockResolvedValueOnce([[[540, 60], [540, 60], [540, 60]], []]);

    const board = await listAvailability('2099-01-01');

    expect(db.execute).not.toHaveBeenCalled();
    expect(sqlText(db.query.mock.calls[0]![0])).toContain('from `cleaners`');
    expect(board.slots.map((slot) => slot.time)).toEqual([...BOOKING_SLOTS]);
    expect(board.slots.find((slot) => slot.time === '09:00')).toEqual({
      time: '09:00', available: false, reason: 'Slot sudah penuh.',
    });
    expect(board.slots.find((slot) => slot.time === '10:00')?.available).toBe(true);
  });
});

describe('booking duration and timestamp contract', () => {
  it('scopes bookings to the customer and reads the real start as epoch milliseconds', async () => {
    const startedAt = Date.parse('2026-10-25T09:00:00+07:00');
    // Urutan kolom mengikuti proyeksi repository, termasuk batas refund sebelum
    // startedAt dan batas edit ulasan setelah koordinat.
    const row = [
      42, 'CG-42', '2026-10-25', '09:00', 'Deep', null, 120,
      '100000.00', '5000.00', '0.00', '105000.00', null, null, null,
      'confirmed', null, null, 1, '', 0, null, null, 0, null, null,
      'Rumah', null, 'Budi', null, null, null, '081234567890', null, 'Jl. Test',
      null, startedAt, null, null, null,
    ];
    customerDb.query.mockResolvedValue([[row], []]);
    const rows = await listCustomerBookings(10);
    const [target, values] = customerDb.query.mock.calls[0]!;
    const sql = sqlText(target);
    expect(sql).toContain('`bookings`.`customer_id` = ?');
    expect(values).toContain(10);
    expect(sql).toContain(
      'UNIX_TIMESTAMP(`cleaner_task_stages`.`started_at`) * 1000',
    );
    expect(rows[0]!.cleanerPhone).toBe('081234567890');
    expect(rows[0]!.serviceDurationMinutes).toBe(120);
    expect(rows[0]!.startedAt).toBe(startedAt);
    expect(
      estimateWorkCompletion(
        rows[0]!.startedAt,
        rows[0]!.serviceDurationMinutes,
      ),
    ).toBe('2026-10-25T04:00:00.000Z');
  });
});
