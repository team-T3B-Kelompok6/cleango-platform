import { describe, expect, it, vi } from 'vitest';

type CapturedQuery = { sql: string; params: unknown[]; method: string };

const capturedQueries = vi.hoisted(() => [] as CapturedQuery[]);

// Pengaman pool lama: modul legacy category.model.ts masih mengimpor pool.
vi.mock('../src/lib/db.js', () => ({
  pool: { query: vi.fn(), execute: vi.fn(), getConnection: vi.fn() },
}));

// Boundary Drizzle: repository/service asli berjalan di atas transport
// mysql-proxy sintetis yang merekam SQL + parameter tanpa koneksi nyata.
vi.mock('../src/config/database.js', async () => {
  const { drizzle } = await import('drizzle-orm/mysql-proxy');

  const fieldOrder = [
    'id',
    'name',
    'resource',
    'description',
    'icon',
    'isActive',
    'createdAt',
    'updatedAt',
  ] as const;

  // Driver value untuk timestamp/datetime: decoder Drizzle menggabungkan string,
  // sehingga Date objek akan jadi Invalid Date.
  const dbTimestamp = '2026-01-01 00:00:00';
  const rows: Array<Record<string, unknown>> = [
    {
      id: 1,
      name: 'Motor',
      resource: 'services',
      description: null,
      icon: null,
      isActive: 1,
      createdAt: dbTimestamp,
      updatedAt: dbTimestamp,
    },
  ];

  const database = drizzle(async (sqlText, params, method) => {
    capturedQueries.push({ sql: sqlText, params, method });

    if (method === 'all') {
      const selected = /limit/i.test(sqlText)
        ? rows.filter((row) => row.id === Number(params[0]))
        : rows;
      return { rows: selected.map((row) => fieldOrder.map((field) => row[field])) };
    }

    if (/^\s*insert\b/i.test(sqlText)) {
      return { rows: [{ insertId: 1, affectedRows: 1 }] };
    }

    if (/^\s*update\b/i.test(sqlText)) {
      const id = Number(params[params.length - 1]);
      const row = rows.find((item) => item.id === id);
      const name = params.find(
        (value): value is string => typeof value === 'string',
      );
      if (row && name !== undefined) row.name = name;
      return { rows: [{ insertId: 0, affectedRows: 1 }] };
    }

    return { rows: [{ insertId: 0, affectedRows: 1 }] };
  });

  return { database };
});

import {
  findCategories,
  findCategoryById,
  insertCategory,
  updateCategoryById,
} from '../src/modules/catalog/category.model.js';

describe('category model without photo target mapping', () => {
  it('does not read or write legacy ai_targets column', async () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    const motor = {
      id: 1,
      name: 'Motor',
      resource: 'services',
      description: null,
      icon: null,
      isActive: 1,
      createdAt: now,
      updatedAt: now,
    };

    expect(await findCategories(false)).toEqual([motor]);
    expect(await findCategoryById(1, false)).toEqual(motor);

    await expect(
      insertCategory({
        name: 'Motor',
        description: null,
        icon: null,
        isActive: true,
      }),
    ).resolves.toEqual(motor);

    await expect(
      updateCategoryById(1, { name: 'Kendaraan' }),
    ).resolves.toEqual({ ...motor, name: 'Kendaraan' });

    const executedSql = capturedQueries.map((query) => query.sql);
    expect(executedSql.length).toBeGreaterThan(0);
    expect(executedSql.some((sql) => /^\s*select\b/i.test(sql))).toBe(true);
    expect(executedSql.some((sql) => /^\s*insert\b/i.test(sql))).toBe(true);
    expect(executedSql.some((sql) => /^\s*update\b/i.test(sql))).toBe(true);
    for (const { sql } of capturedQueries)
      expect(sql).not.toMatch(/ai_targets|aiTargets/);
  });
});
