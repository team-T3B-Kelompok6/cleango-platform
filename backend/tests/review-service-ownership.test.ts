import { beforeEach, describe, expect, it, vi } from 'vitest';

// Transport sintetis: SQL dibentuk Drizzle mysql2 sungguhan,transaksi dapat diamati.
const harness = vi.hoisted(() => {
  const statements: Array<{ sql: string; params: unknown[] }> = [];
  const state = {
    statements,
    commits: 0,
    rollbacks: 0,
    insertId: 7,
    rows: [] as unknown[][],
  };

  function respond(sql: string, params: unknown[]): [unknown, unknown] {
    statements.push({ sql, params });
    if (/^commit/i.test(sql)) {
      state.commits += 1;
      return [{}, undefined];
    }
    if (/^rollback/i.test(sql)) {
      state.rollbacks += 1;
      return [{}, undefined];
    }
    if (/^begin/i.test(sql)) return [{}, undefined];
    if (/^insert/i.test(sql)) {
      return [{ insertId: state.insertId, affectedRows: 1 }, undefined];
    }
    if (/^(update|delete)/i.test(sql)) return [{ affectedRows: 1 }, undefined];
    if (/^select/i.test(sql)) return [state.rows, undefined];
    return [{}, undefined];
  }

  function sqlOf(query: { sql: string } | string): string {
    return typeof query === 'string' ? query : query.sql;
  }

  const connection = {
    async query(query: { sql: string } | string, params: unknown[] = []) {
      return respond(sqlOf(query), params);
    },
    async execute(sql: string, params: unknown[] = []) {
      return respond(sql, params);
    },
    release() {},
    end() {},
  };

  const pool = {
    async getConnection() {
      return connection;
    },
    async query(query: { sql: string } | string, params: unknown[] = []) {
      return respond(sqlOf(query), params);
    },
    async execute(sql: string, params: unknown[] = []) {
      return respond(sql, params);
    },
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
  createBookingReview,
  updateBookingReview,
} from '../src/modules/review/review.model.js';

// Urutan row mengikuti select repository: bookingId, serviceId, status, completedAt,
// reviewId, rating, comment, createdAt, updatedAt.
function bookingStateRow(overrides: Record<number, unknown> = {}): unknown[] {
  // Kolom tanggal yang dipilih lewat UNIX_TIMESTAMP dikembalikan dalam milidetik.
  const row: unknown[] = [
    12,
    8,
    'completed',
    String(Date.now()),
    null,
    null,
    null,
    null,
    null,
  ];
  for (const [index, value] of Object.entries(overrides)) {
    row[Number(index)] = value;
  }
  return row;
}

beforeEach(() => {
  harness.state.statements.length = 0;
  harness.state.commits = 0;
  harness.state.rollbacks = 0;
  harness.state.insertId = 7;
  harness.state.rows = [bookingStateRow()];
});

describe('review belongs to service, not assigned cleaner', () => {
  it.each([null, String(Date.now() - 30 * 86_400_000)])(
    'accepts a first review of a completed order with completion timestamp %s',
    async (completedAt) => {
      harness.state.rows = [bookingStateRow({ 3: completedAt })];
      expect(await createBookingReview(3, 12, { rating: 5, comment: null }))
        .toEqual({ ok: true, id: 7 });
      harness.state.rows = [bookingStateRow({ 3: completedAt, 4: 7 })];
      expect(await createBookingReview(3, 12, { rating: 5, comment: null }))
        .toEqual({ ok: false, reason: 'DUPLICATE' });
    },
  );

  it('creates service review without a cleaner link or cleaner rating writes', async () => {
    expect(
      await createBookingReview(3, 12, { rating: 5, comment: 'Bersih' }),
    ).toEqual({ ok: true, id: 7 });

    const { statements, commits } = harness.state;
    expect(statements.length).toBeGreaterThan(0);

    const select = statements.find((statement) =>
      statement.sql.startsWith('select'),
    );
    expect(select).toBeDefined();
    expect(select?.sql).toContain('from `bookings`');
    expect(select?.sql).not.toContain('cleaner_assignments');
    expect(select?.sql).not.toContain('cleaner_id');

    const insert = statements.find((statement) =>
      statement.sql.startsWith('insert into `reviews`'),
    );
    expect(insert?.sql).toContain('service_id');
    // Drizzle mencantumkan kolom legacy cleaner_id dengan DEFAULT, bukan mengikat
    // cleaner dari service. Slot values cleaner_id harus default/NULL.
    const insertShape = /\(([^)]*)\)\s*values\s*\(([^)]*)\)/i.exec(
      insert?.sql ?? '',
    );
    const insertColumns = (insertShape?.[1] ?? '')
      .split(',')
      .map((column) => column.trim());
    const insertValues = (insertShape?.[2] ?? '')
      .split(',')
      .map((value) => value.trim());
    const cleanerIndex = insertColumns.indexOf('`cleaner_id`');
    expect(cleanerIndex).toBeGreaterThanOrEqual(0);
    expect(['default', 'null']).toContain(
      insertValues[cleanerIndex]?.toLowerCase(),
    );
    expect(insert?.params).toEqual([12, 3, 8, 5, 'Bersih']);

    expect(
      statements.some((statement) =>
        statement.sql.includes('update `cleaners`'),
      ),
    ).toBe(false);
    expect(commits).toBe(1);
  });

  it('edits existing legacy review without recalculating cleaner rating', async () => {
    harness.state.rows = [
      bookingStateRow({
        4: 7,
        7: String(Date.now()),
      }),
    ];
    expect(
      await updateBookingReview(3, 12, { rating: 2, comment: null }),
    ).toEqual({ ok: true });

    const update = harness.state.statements.find((statement) =>
      statement.sql.startsWith('update `reviews`'),
    );
    expect(update?.sql).not.toContain('cleaner_id');
    expect(update?.params).toEqual([2, null, 7]);
    expect(
      harness.state.statements.some((statement) =>
        statement.sql.includes('update `cleaners`'),
      ),
    ).toBe(false);
    expect(harness.state.commits).toBe(1);
  });

  it('menolak guard dengan rollback transaksi dan mengembalikan result', async () => {
    harness.state.rows = [bookingStateRow({ 4: 7 })];
    expect(
      await createBookingReview(3, 12, { rating: 5, comment: 'Duplikat' }),
    ).toEqual({ ok: false, reason: 'DUPLICATE' });

    expect(harness.state.rollbacks).toBe(1);
    expect(harness.state.commits).toBe(0);
    expect(
      harness.state.statements.some((statement) =>
        statement.sql.startsWith('insert into'),
      ),
    ).toBe(false);
  });
});
