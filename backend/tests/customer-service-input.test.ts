import { beforeEach, describe, expect, it, vi } from 'vitest';

// Transport sintetis: SQL dibentuk Drizzle mysql2 sungguhan, params dapat
// diamati tanpa membuat atau mengubah akun di database mana pun.
const harness = vi.hoisted(() => {
  const statements: Array<{ sql: string; params: unknown[] }> = [];
  const state = {
    statements,
    selectResults: [] as unknown[][],
    affectedRows: 1,
    insertId: 7,
  };

  // Urutan row mengikuti select repository: id, name, email, phone, isActive,
  // createdAt, address, city, orderCount, totalSpent.
  function customerRow(overrides: Record<number, unknown> = {}): unknown[] {
    const row: unknown[] = [
      1,
      'Pelanggan QA',
      'qa@example.invalid',
      '081234567890',
      true,
      '2026-01-01 00:00:00.000',
      'Jl. QA',
      'Malang',
      0,
      0,
    ];
    for (const [index, value] of Object.entries(overrides)) {
      row[Number(index)] = value;
    }
    return row;
  }

  function respond(sql: string, params: unknown[]): [unknown, unknown] {
    statements.push({ sql, params });
    if (/^insert/i.test(sql)) {
      return [{ insertId: state.insertId, affectedRows: 1 }, undefined];
    }
    if (/^(update|delete)/i.test(sql)) return [{ affectedRows: state.affectedRows }, undefined];
    // mysql2 mengembalikan result[0] sebagai array 2D: daftar row per query.
    if (/^select/i.test(sql)) return [[state.selectResults.shift() ?? []], undefined];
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

  return { state, pool, customerRow };
});

vi.mock('../src/config/database.js', async () => {
  const { drizzle } = await import('drizzle-orm/mysql2');
  const database = drizzle(harness.pool as never);
  return { database, db: database, closeDatabase: async () => undefined };
});

import { updateCustomerById } from '../src/services/customer.service.js';

beforeEach(() => {
  harness.state.statements.length = 0;
  harness.state.selectResults = [
    harness.customerRow(),
    harness.customerRow({ 1: 'Nama Baru', 2: 'baru@example.invalid', 3: null, 4: false }),
  ];
  harness.state.affectedRows = 1;
});

describe('customer service input transport', () => {
  it('phone kosong jadi null; email dan active diteruskan ke update users', async () => {
    const result = await updateCustomerById(1, {
      name: 'Nama Baru',
      phone: '',
      email: 'baru@example.invalid',
      active: false,
    });

    expect(result).toMatchObject({
      id: '1',
      name: 'Nama Baru',
      phone: '',
      active: false,
    });

    const updates = harness.state.statements.filter((statement) =>
      statement.sql.startsWith('update `users`'),
    );
    expect(updates).toHaveLength(1);
    expect(updates[0]?.params).toEqual([
      'Nama Baru',
      'baru@example.invalid',
      null,
      false,
      1,
      'customer',
    ]);
    expect(
      harness.state.statements.some((statement) => statement.sql.startsWith('insert')),
    ).toBe(false);
  });

  it('update nama saja tidak mengirim field kontak atau akses', async () => {
    await updateCustomerById(1, { name: 'Nama Saja' });

    const update = harness.state.statements.find((statement) =>
      statement.sql.startsWith('update `users`'),
    );
    expect(update?.params).toEqual(['Nama Saja', 1, 'customer']);
    expect(update?.sql).not.toContain('`email`');
    expect(update?.sql).not.toContain('`phone`');
    expect(update?.sql).not.toContain('`is_active`');
    expect(
      harness.state.statements.some((statement) => statement.sql.startsWith('insert')),
    ).toBe(false);
  });
});
