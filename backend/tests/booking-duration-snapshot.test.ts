import { readFileSync } from 'node:fs';
import type { Pool } from 'mysql2/promise';
import { describe, expect, it, vi } from 'vitest';

type QueryInput = { sql: string; values?: unknown[]; rowsAsArray?: boolean };

// Transport mysql2 sintetis untuk membuktikan SQL yang benar-benar dibangun
// Drizzle, bukan teks file shim.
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

const schema = readFileSync(new URL('../database.sql', import.meta.url), 'utf8');
const bookingCreate = readFileSync(
  new URL('../src/modules/booking/booking-create.ts', import.meta.url),
  'utf8',
);
const migration = readFileSync(
  new URL('../scripts/apply-database.mjs', import.meta.url),
  'utf8',
);

describe('booking SOP duration snapshot', () => {
  it('stores the SOP duration on the booking row', () => {
    const bookings = schema.slice(
      schema.indexOf('CREATE TABLE IF NOT EXISTS bookings'),
      schema.indexOf('CREATE TABLE IF NOT EXISTS cleaner_assignments'),
    );
    expect(bookings).toMatch(/service_duration_minutes SMALLINT UNSIGNED NOT NULL/);
  });

  it('adds the column to existing databases', () => {
    expect(migration).toContain("'service_duration_minutes'");
  });

  it('copies the catalog duration into the booking at insert time', () => {
    expect(bookingCreate).toMatch(/SELECT price, duration_minutes FROM services/);
    expect(bookingCreate).toMatch(/service_duration_minutes/);
  });

  it('reads the snapshot instead of the live catalog value', async () => {
    const { findCustomerBooking } = await import('../src/services/booking-read.service.js');
    await findCustomerBooking(1, 2);
    const { sql } = state.calls.at(-1)!;
    const coalesce = sql.indexOf(
      'COALESCE(`bookings`.`service_duration_minutes`, `services`.`duration_minutes`)',
    );
    // Snapshot booking harus muncul lebih dulu, di dalam COALESCE.
    expect(coalesce).toBeGreaterThan(-1);
    expect(sql.indexOf('`bookings`.`service_duration_minutes`')).toBeLessThan(
      sql.indexOf('`services`.`duration_minutes`'),
    );
    expect(sql).not.toMatch(/`services`\.`duration_minutes`\s+as\s+`serviceDurationMinutes`/i);
  });
});
