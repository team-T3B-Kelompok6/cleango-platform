import { beforeEach, describe, expect, it, vi } from 'vitest';

type Call = { sql: string; params: unknown[] };

// Transport Drizzle sintetis: menangkap SQL/params repository dan mengembalikan
// [rows, fields] seperti mysql2. DB utama tidak disentuh.
const cancelState = vi.hoisted(() => {
  const calls: Call[] = [];
  let rows: { bookingId: number; cancelledAtMs: number }[] = [];
  const fields = [{ name: 'bookingId' }, { name: 'cancelledAtMs' }];

  const sqlOf = (target: unknown): string => {
    if (typeof target === 'string') return target;
    if (target && typeof target === 'object' && 'sql' in target) {
      const value = (target as { sql?: unknown }).sql;
      return typeof value === 'string' ? value : '';
    }
    return '';
  };

  const paramsOf = (target: unknown, values: unknown): unknown[] => {
    if (Array.isArray(values)) return values;
    if (target && typeof target === 'object') {
      const record = target as Record<string, unknown>;
      if (Array.isArray(record.params)) return record.params;
      if (Array.isArray(record.values)) return record.values;
    }
    return [];
  };

  const run = (target: unknown, values?: unknown): Promise<[unknown[], unknown[]]> => {
    const sql = sqlOf(target);
    const params = paramsOf(target, values);
    calls.push({ sql, params });
    // Query agregat memakai HAVING epoch <= cutoff; cutoff selalu param terakhir.
    // Tirukan filter itu agar semantik 7 hari diuji, bukan dilewati.
    const cutoff = /UNIX_TIMESTAMP\(MAX\(/i.test(sql) && /having/i.test(sql)
      ? params[params.length - 1]
      : undefined;
    const selected = typeof cutoff === 'number'
      ? rows.filter((row) => row.cancelledAtMs <= cutoff)
      : rows;
    const wantsArray =
      !!target && typeof target === 'object' &&
      (target as { rowsAsArray?: unknown }).rowsAsArray === true;
    return Promise.resolve([
      wantsArray
        ? selected.map((row) => [row.bookingId, row.cancelledAtMs])
        : selected.map((row) => ({ bookingId: row.bookingId, cancelledAtMs: row.cancelledAtMs })),
      fields,
    ]);
  };

  return {
    calls,
    setRows(value: { bookingId: number; cancelledAtMs: number }[]) {
      rows = value;
    },
    transport: { query: run, execute: run },
  };
});

vi.mock('../src/config/database.js', async () => {
  const { drizzle } = await import('drizzle-orm/mysql2');
  const database = drizzle(cancelState.transport as never);
  return { database, db: database, closeDatabase: async () => {} };
});

import {
  cancellationCutoff,
  filterAdminOrderRows,
} from '../src/services/order-cancellation.service.js';

const NOW = new Date('2026-11-23T00:00:00.000Z');

beforeEach(() => {
  cancelState.calls.length = 0;
  cancelState.setRows([]);
});

describe('visibilitas pembatalan admin', () => {
  it('menyembunyikan cancelled tepat di batas 7 hari; yang lebih baru atau tanpa riwayat tetap tampil', async () => {
    const cutoff = cancellationCutoff(NOW);
    expect(cutoff.toISOString()).toBe('2026-11-16T00:00:00.000Z');

    const rows = [
      { id: 1, databaseStatus: 'cancelled' },
      { id: 2, databaseStatus: 'cancelled' },
      { id: 3, databaseStatus: 'cancelled' },
      { id: 4, databaseStatus: 'confirmed' },
      { id: 5, databaseStatus: 'awaiting_payment' },
    ];
    cancelState.setRows([
      { bookingId: 1, cancelledAtMs: cutoff.getTime() },
      { bookingId: 2, cancelledAtMs: cutoff.getTime() + 1 },
    ]);

    const visible = await filterAdminOrderRows(rows, NOW);

    expect(visible.map((row) => row.id)).toEqual([2, 3, 4, 5]);
    expect(cancelState.calls).toHaveLength(1);
    const { sql, params } = cancelState.calls[0]!;
    expect(sql).toContain('UNIX_TIMESTAMP(MAX(`booking_status_history`.`created_at`)) * 1000');
    expect(sql).toContain('`bookings`.`status` = ?');
    expect(sql).toContain('`booking_status_history`.`status` = ?');
    expect(params).toContain('cancelled');
    expect(params).toContain(cutoff.getTime());
  });

  it('mempertahankan cancelled tanpa riwayat pembatalan', async () => {
    const rows = [{ id: 8, databaseStatus: 'cancelled' }];

    const visible = await filterAdminOrderRows(rows, NOW);

    expect(visible.map((row) => row.id)).toEqual([8]);
    expect(cancelState.calls).toHaveLength(1);
  });

  it('tidak menyembunyikan status current non-cancelled walau pun ada riwayat pembatalan', async () => {
    const rows = [{ id: 9, databaseStatus: 'confirmed' }];

    const visible = await filterAdminOrderRows(rows, NOW);

    expect(visible.map((row) => row.id)).toEqual([9]);
    expect(cancelState.calls).toHaveLength(0);
  });

  it('menyaring banyak pesanan cancelled dengan satu query teragregasi, bukan N+1', async () => {
    const rows = Array.from({ length: 25 }, (_, index) => ({
      id: 100 + index,
      databaseStatus: 'cancelled',
    }));

    const visible = await filterAdminOrderRows(rows, NOW);

    expect(visible).toHaveLength(25);
    expect(cancelState.calls).toHaveLength(1);
    const { params } = cancelState.calls[0]!;
    for (const row of rows) expect(params).toContain(row.id);
  });
});
