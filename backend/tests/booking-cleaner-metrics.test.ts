import type { Pool } from 'mysql2/promise';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type QueryInput = { sql: string; values?: unknown[]; rowsAsArray?: boolean };

// Transport mysql2 sintetis: jalur Drizzle memakai query(), bukan execute().
const state = vi.hoisted(() => ({
  calls: [] as { sql: string; params: unknown[] }[],
}));

const transport = vi.hoisted(() => ({
  query(input: string | QueryInput, params: unknown[] = []) {
    const sql = typeof input === 'string' ? input : String(input?.sql ?? '');
    const values = params.length ? params : typeof input === 'string' ? [] : (input.values ?? []);
    state.calls.push({ sql, params: values });
    return [[], []];
  },
  execute(sql: string, params: unknown[] = []) {
    state.calls.push({ sql, params });
    return [[], []];
  },
}));

vi.mock('../src/lib/db.js', () => ({ pool: transport }));
vi.mock('../src/config/database.js', async () => {
  const { drizzle } = await import('drizzle-orm/mysql2');
  // Transport sintetis mengikuti kontrak pool yang dipakai Drizzle.
  const database = drizzle(transport as unknown as Pool);
  return { database, db: database, closeDatabase: async () => {} };
});

import { findCustomerBooking, listCustomerBookings } from '../src/modules/booking/booking.model.js';

beforeEach(() => {
  state.calls.length = 0;
});

describe('customer booking cleaner metrics', () => {
  it.each([
    ['detail', () => findCustomerBooking(4, 12)],
    ['list', () => listCustomerBookings(4)],
  ])('%s returns completed unique bookings, not a person rating', async (_label, read) => {
    await read();
    const { sql, params } = state.calls.at(-1)!;
    expect(sql).not.toContain('average_rating');
    expect(sql).toContain('CASE WHEN `cleaners`.`id` IS NULL THEN NULL ELSE');
    expect(sql).toMatch(/COUNT\(DISTINCT `completed`\.`id`\)/);
    expect(sql).toMatch(/`completed`\.`status` = \?/);
    expect(params).toContain('completed');
    expect(sql).toMatch(/`assigned`\.`cleaner_id` = `cleaners`\.`id`/);
  });
});
