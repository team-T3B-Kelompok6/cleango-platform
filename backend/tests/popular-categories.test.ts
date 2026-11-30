import { describe, expect, it, vi } from 'vitest';

type CapturedQuery = { sql: string; params: unknown[]; method: string };

const capturedQueries = vi.hoisted(() => [] as CapturedQuery[]);

// Satu baris sintetis; expected DTO menurunkan semua nilai dari sini, bukan seed.
const transportRows = vi.hoisted(() => [
  { id: 7, name: 'Motor', iconUrl: '/uploads/catalog-optimized/motor.webp', serviceCount: 3, orderCount: 2, firstServiceId: 11 },
]);

// Boundary Drizzle: service/repository asli berjalan di atas transport
// mysql-proxy sintetis yang merekam SQL + parameter tanpa koneksi nyata.
vi.mock('../src/config/database.js', async () => {
  const { drizzle } = await import('drizzle-orm/mysql-proxy');

  const fieldOrder = [
    'id',
    'name',
    'iconUrl',
    'serviceCount',
    'orderCount',
    'firstServiceId',
  ] as const;

  const database = drizzle(async (sqlText, params, method) => {
    capturedQueries.push({ sql: sqlText, params, method });
    return {
      rows: transportRows.map((row) => fieldOrder.map((field) => row[field])),
    };
  });

  return { database };
});

import { listPopularServiceCategories } from '../src/modules/catalog/category.model.js';

function lastQuery(): CapturedQuery {
  const query = capturedQueries[capturedQueries.length - 1];
  expect(query, 'SQL popular harus terekam').toBeDefined();
  return query!;
}

function lastParam(query: CapturedQuery): unknown {
  return query.params[query.params.length - 1];
}

describe('popular service categories', () => {
  it('counts only completed bookings', async () => {
    const result = await listPopularServiceCategories(8);
    expect(result).toEqual([
      {
        id: '7',
        name: 'Motor',
        iconUrl: '/uploads/catalog-optimized/motor.webp',
        serviceCount: 3,
        orderCount: 2,
        firstServiceId: '11',
      },
    ]);

    expect(capturedQueries.length).toBeGreaterThan(0);
    const query = lastQuery();
    const sql = query.sql.toLowerCase();

    // Predikat berparameter: literal lama diganti placeholder + params.
    expect(sql).toContain('`status` = ?');
    expect(query.params).toContain('completed');
    expect(sql).toContain('`service_categories`.`resource` = ?');
    expect(query.params).toContain('services');
    expect(sql).toContain('order by');
    expect(sql).toMatch(/order by .*desc/);
  });

  it('returns every active category, not only the ordered ones', async () => {
    await listPopularServiceCategories(8);
    const query = lastQuery();
    const sql = query.sql.toLowerCase();

    // WHERE luar hanya resource + is_active, lalu langsung order by:
    // booking completed tidak memfilter kategori, kategori tanpa order tetap ada.
    // Drizzle and(...) membungkus dua predikat dengan (...), jadi tanda kurung
    // dinormalisasi sebelum cocok pola.
    const flattened = sql.replace(/[()]/g, '');
    expect(flattened).toMatch(
      /where `service_categories`\.`resource` = \? and `service_categories`\.`is_active` = \? order by/i,
    );
    const outerWhere = sql
      .slice(sql.lastIndexOf('where'), sql.indexOf('order by'))
      .toLowerCase();
    expect(outerWhere).not.toContain('bookings');
    expect(outerWhere).not.toContain('`status`');
    expect(query.params).toContain('services');
    expect(query.params).toContain(true);
  });

  it('clamps the limit', async () => {
    await listPopularServiceCategories(999);
    let query = lastQuery();
    expect(query.sql.trim().toLowerCase()).toMatch(/limit \?$/);
    expect(lastParam(query)).toBe(50);

    capturedQueries.length = 0;
    // Math.trunc(0) || 8 = 8: nol bukan nilai valid, jatuh ke default 8.
    await listPopularServiceCategories(0);
    query = lastQuery();
    expect(query.sql.trim().toLowerCase()).toMatch(/limit \?$/);
    expect(lastParam(query)).toBe(8);

    capturedQueries.length = 0;
    // Batas bawah clamp: negatif naik ke 1, bukan 0.
    await listPopularServiceCategories(-5);
    query = lastQuery();
    expect(query.sql.trim().toLowerCase()).toMatch(/limit \?$/);
    expect(lastParam(query)).toBe(1);
  });
});
