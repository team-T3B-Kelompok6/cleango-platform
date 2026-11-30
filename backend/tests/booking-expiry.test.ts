import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  execute: vi.fn(),
  query: vi.fn(),
  getConnection: vi.fn(),
}));

vi.mock('../src/lib/db.js', () => ({ pool: db }));

import {
  expireExpiredAwaitingBookings,
} from '../src/modules/booking/booking.model.js';

type QueryRecord = { sql: string; params: unknown[] };

function ambilSql(target: unknown): string {
  if (typeof target === 'string') return target;
  if (typeof target === 'object' && target !== null && 'sql' in target) {
    const nilai = (target as { sql?: unknown }).sql;
    return typeof nilai === 'string' ? nilai : '';
  }
  return '';
}

// Transport sintetis untuk Drizzle expiry; select expired dikembalikan per tes.
function buatConnection(rowsFor: (sql: string) => unknown[][]) {
  const queries: QueryRecord[] = [];
  return {
    queries,
    async query(target: unknown, values?: unknown): Promise<unknown[]> {
      const sql = ambilSql(target);
      const params = Array.isArray(values) ? values : [];
      queries.push({ sql, params });
      return [rowsFor(sql), []];
    },
  };
}

function cariUpdate(queries: QueryRecord[], tabel: string): QueryRecord | undefined {
  return queries.find((q) => q.sql.startsWith('update ') && q.sql.includes(`\`${tabel}\``));
}

describe('expireExpiredAwaitingBookings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('cancels expired awaiting_payment bookings and releases promo and payments', async () => {
    const connection = buatConnection((sql) => {
      if (/hold_until/i.test(sql)) return [[101, 5], [102, null]];
      return [];
    });

    const count = await expireExpiredAwaitingBookings(connection as never);
    expect(count).toBe(2);

    const batalkan = cariUpdate(connection.queries, 'bookings');
    expect(batalkan).toBeDefined();
    expect(batalkan?.sql).toContain('cancellation_reason');
    expect(batalkan?.params).toContain(101);
    expect(batalkan?.params).toContain(102);
    expect(batalkan?.params).toContain('cancelled');
    expect(batalkan?.params).toContain('Batas waktu pembayaran habis.');

    const payments = cariUpdate(connection.queries, 'payments');
    expect(payments).toBeDefined();
    expect(payments?.params).toContain('expired');
    expect(payments?.params).toContain(101);
    expect(payments?.params).toContain(102);

    const usages = cariUpdate(connection.queries, 'promo_usages');
    expect(usages).toBeDefined();
    expect(usages?.params).toContain('released');

    const promos = cariUpdate(connection.queries, 'promos');
    expect(promos).toBeDefined();
    expect(promos?.params).toContain(5);
  });

  it('does nothing when no bookings are expired', async () => {
    const connection = buatConnection(() => []);

    const count = await expireExpiredAwaitingBookings(connection as never);
    expect(count).toBe(0);
    expect(connection.queries).toHaveLength(1);
    expect(connection.queries[0]?.sql).toContain('hold_until');
    expect(
      connection.queries.some((q) => q.sql.startsWith('update ')),
    ).toBe(false);
  });
});
