import { beforeEach, describe, expect, it, vi } from 'vitest';

// Transport sintetis: model shim -> service -> config/database memakai Drizzle
// mysql2 sungguhan di atas pool palsu. SELECT mengembalikan baris dua dimensi
// (rowsAsArray) mengikuti proyeksi adminId, bookingId, readAt; INSERT memakai
// affectedRows dari state seperti angka lama.
type FakeQuery = { sql: string; rowsAsArray?: boolean } | string;

const harness = vi.hoisted(() => {
  const statements: Array<{ sql: string; params: unknown[] }> = [];
  const state = {
    statements,
    insertId: 0,
    affectedRows: 0,
    rows: [] as unknown[][],
  };

  function sqlOf(query: FakeQuery): string {
    return typeof query === 'string' ? query : query.sql;
  }

  function respond(query: FakeQuery, params: unknown[] = []): [unknown, undefined] {
    const sql = sqlOf(query);
    statements.push({ sql, params });
    if (/^\s*insert/i.test(sql)) {
      return [{ insertId: state.insertId, affectedRows: state.affectedRows }, undefined];
    }
    return [state.rows, undefined];
  }

  const pool = {
    query: async (query: FakeQuery, params: unknown[] = []) => respond(query, params),
    execute: async (query: FakeQuery, params: unknown[] = []) => respond(query, params),
    end() {},
  };

  return { state, pool };
});

vi.mock('../src/config/database.js', async () => {
  const { drizzle } = await import('drizzle-orm/mysql2');
  const database = drizzle(harness.pool as never);
  return { database, db: database, closeDatabase: async () => undefined };
});

import {
  markAdminNotificationsRead,
  listAdminReadReceipts,
} from '../src/modules/notifications/admin-notification.model.js';

function normalize(sql: string): string {
  return sql.replace(/`/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function lastStatement() {
  return harness.state.statements[harness.state.statements.length - 1];
}

beforeEach(() => {
  harness.state.statements.length = 0;
  harness.state.insertId = 0;
  harness.state.affectedRows = 0;
  harness.state.rows = [];
});

describe('markAdminNotificationsRead', () => {
  it('returns 0 for empty booking IDs', async () => {
    const count = await markAdminNotificationsRead(1, []);
    expect(count).toBe(0);
    expect(harness.state.statements).toHaveLength(0);
  });

  it('inserts receipts with flat placeholders for up to 8 IDs', async () => {
    harness.state.affectedRows = 3;
    const count = await markAdminNotificationsRead(7, [101, 102, 103]);
    expect(count).toBe(3);

    const statement = lastStatement();
    expect(statement).toBeDefined();
    const sql = normalize(statement!.sql);
    expect(sql).toContain('insert into admin_notification_receipts');
    expect(sql).toContain('on duplicate key update');
    expect(Array.isArray(statement!.params)).toBe(true);
    expect(statement!.params.length).toBe(6);
    expect(statement!.params).toEqual([7, 101, 7, 102, 7, 103]);
  });

  it('limits to max 8 booking IDs', async () => {
    harness.state.affectedRows = 8;
    const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    await markAdminNotificationsRead(7, ids);

    const statement = lastStatement();
    expect(statement).toBeDefined();
    const sql = normalize(statement!.sql);
    const valueCount = (sql.match(/\(\?, \?, default\)/g) ?? []).length;
    expect(valueCount).toBe(8);
    expect(statement!.params.length).toBe(16);
  });

  it('is idempotent on duplicate admin/booking pair', async () => {
    harness.state.affectedRows = 2;
    const count = await markAdminNotificationsRead(7, [101]);
    expect(count).toBe(2);

    const sql = normalize(lastStatement()!.sql);
    expect(sql).toContain('on duplicate key update');
    // Duplikat mempertahankan kolom read_at, bukan menulis NOW().
    expect(sql).toContain('read_at = admin_notification_receipts.read_at');
  });

  it('only marks for the given admin id', async () => {
    harness.state.affectedRows = 1;
    await markAdminNotificationsRead(9, [50]);
    const params = lastStatement()!.params;
    expect(params[0]).toBe(9);
    expect(params[1]).toBe(50);
  });

  it('throws 400 INVALID_BOOKING_IDS when bookingIds is not an array', async () => {
    await expect(
      markAdminNotificationsRead(1, null as unknown as number[]),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: 'INVALID_BOOKING_IDS',
    });
    expect(harness.state.statements).toHaveLength(0);
  });

  it('validates every ID before slicing the batch to 8', async () => {
    const ids = [1, 2, 3, 4, 5, 6, 7, 8, -1];
    await expect(markAdminNotificationsRead(7, ids)).rejects.toMatchObject({
      statusCode: 400,
      code: 'INVALID_BOOKING_IDS',
    });
    expect(harness.state.statements).toHaveLength(0);
  });

  it.each([
    [-1],
    [0],
    [1.5],
    [NaN],
    [Infinity],
    ['101'],
  ])('throws 400 INVALID_BOOKING_IDS and does not call DB for %p', async (ids) => {
    await expect(
      markAdminNotificationsRead(1, ids as unknown as number[]),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: 'INVALID_BOOKING_IDS',
    });
    expect(harness.state.statements).toHaveLength(0);
  });
});

describe('listAdminReadReceipts', () => {
  it('returns read booking IDs for the given admin', async () => {
    harness.state.rows = [
      [7, 101, '2026-01-01 00:00:00'],
      [7, 102, '2026-01-01 00:00:01'],
    ];
    const ids = await listAdminReadReceipts(7);
    expect(ids).toEqual([101, 102]);

    const statement = lastStatement();
    expect(statement).toBeDefined();
    const sql = normalize(statement!.sql);
    expect(sql).toContain('admin_notification_receipts');
    expect(sql).toContain('admin_id = ?');
    expect(statement!.params).toEqual([7]);
  });

  it('returns empty array when no receipts exist', async () => {
    harness.state.rows = [];
    const ids = await listAdminReadReceipts(7);
    expect(ids).toEqual([]);
  });

  it('does not leak receipts between admins', async () => {
    harness.state.rows = [[7, 101, '2026-01-01 00:00:00']];
    await listAdminReadReceipts(7);
    expect(harness.state.statements[0]!.params[0]).toBe(7);

    harness.state.rows = [[8, 202, '2026-01-01 00:00:00']];
    const second = await listAdminReadReceipts(8);
    expect(second).toEqual([202]);
    expect(harness.state.statements[1]!.params[0]).toBe(8);
  });
});
