import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { NextFunction, Request, Response } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const resolveBookableServiceId = vi.hoisted(() => vi.fn());

type QueryObject = { sql: string; rowsAsArray?: boolean };

// Transport together: SQL dibentuk Drizzle mysql2 sungguhan, dijalankan SQLite lokal.
const transport = vi.hoisted(() => {
  let sqlite: DatabaseSync | undefined;
  const statements: Array<{ sql: string; params: unknown[] }> = [];

  const bind = (value: unknown): SQLInputValue => {
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'bigint'
    ) {
      return value;
    }
    throw new TypeError(`parameter SQLite tidak didukung: ${typeof value}`);
  };
  const bindAll = (values: unknown[] = []) => values.map(bind);
  const isWrite = (sql: string) => /^\s*(insert|update|delete)\b/i.test(sql);
  const sqlOf = (input: string | QueryObject) =>
    typeof input === 'string' ? input : String(input?.sql ?? '');
  const connection = (): DatabaseSync => {
    if (!sqlite) throw new Error('transport SQLite belum diinisialisasi');
    return sqlite;
  };

  function runWrite(sql: string, values: unknown[]) {
    const info = connection().prepare(sql).run(...bindAll(values));
    return [
      { insertId: Number(info.lastInsertRowid), affectedRows: Number(info.changes) },
      [],
    ];
  }

  function selectRows(
    statement: ReturnType<DatabaseSync['prepare']>,
    values: SQLInputValue[],
    rowsAsArray: boolean,
  ) {
    // node:sqlite mengembalikan array per baris dengan urutan kolom SELECT.
    // Object.values(row) menimpa kolom JOIN yang namanya sama.
    if (rowsAsArray) statement.setReturnArrays(true);
    return statement.all(...values) as unknown[];
  }

  function query(input: string | QueryObject, values: unknown[] = []) {
    const sql = sqlOf(input);
    statements.push({ sql, params: bindAll(values) });
    if (isWrite(sql)) return runWrite(sql, values);
    const rowsAsArray = typeof input !== 'string' && input.rowsAsArray === true;
    return [selectRows(connection().prepare(sql), bindAll(values), rowsAsArray), []];
  }

  function execute(input: string | QueryObject, values: unknown[] = []) {
    const sql = sqlOf(input);
    statements.push({ sql, params: bindAll(values) });
    if (isWrite(sql)) return runWrite(sql, values);
    const rowsAsArray = typeof input !== 'string' && input.rowsAsArray === true;
    return [selectRows(connection().prepare(sql), bindAll(values), rowsAsArray), []];
  }

  return {
    use(db: DatabaseSync) {
      sqlite = db;
    },
    statements,
    query,
    execute,
  };
});

vi.mock('../src/config/database.js', async () => {
  const { drizzle } = await import('drizzle-orm/mysql2');
  return { database: drizzle(transport as never), closeDatabase: async () => {} };
});

vi.mock('../src/modules/booking/booking.model.js', () => ({ resolveBookableServiceId }));

import {
  findServices,
  findServiceSummary,
} from '../src/modules/catalog/service.model.js';
import {
  getServices,
  getServiceDetail,
} from '../src/modules/catalog/customer/service.controller.js';

interface ServiceData {
  id: number;
  orderCount: number;
  reviewCount: number;
  rating: number | null;
}

interface DetailData {
  orderCount: number;
  reviewCount: number;
  rating: number | null;
}

function fakeResponse() {
  let body: { data: unknown } | null = null;
  const res = {
    status: vi.fn((_code: number) => res),
    json: vi.fn((payload: { data: unknown }) => {
      body = payload;
      return res;
    }),
  };
  return {
    res,
    get body(): { data: unknown } | null {
      return body;
    },
  };
}

function fakeRequest(
  q: Record<string, string> = {},
  params: Record<string, string> = {},
): Request {
  return { query: q, params } as unknown as Request;
}

function jsonData(response: { body: { data: unknown } | null }): { data: unknown } {
  if (!response.body) throw new Error('response body belum diset');
  return response.body;
}

function nextOf(callback: (err: unknown) => void): NextFunction {
  return (err?: unknown) => callback(err);
}

let db: DatabaseSync;

beforeEach(() => {
  transport.statements.length = 0;
  resolveBookableServiceId.mockReset();
  resolveBookableServiceId.mockImplementation((id: string) => {
    const n = Number(id);
    return Number.isInteger(n) && n > 0 ? n : null;
  });

  db = new DatabaseSync(':memory:');
  transport.use(db);
  db.exec(`
    CREATE TABLE service_categories (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      resource TEXT NOT NULL DEFAULT 'services',
      description TEXT,
      icon_url TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT
    );
    CREATE TABLE services (
      id INTEGER PRIMARY KEY,
      category_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      description TEXT,
      price TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL,
      duration_label TEXT,
      image_url TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      archived_at TEXT,
      created_at TEXT,
      updated_at TEXT
    );
    CREATE TABLE service_inclusions (
      id INTEGER PRIMARY KEY,
      service_id INTEGER NOT NULL,
      description TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE bookings (id INTEGER PRIMARY KEY, service_id INTEGER NOT NULL, status TEXT NOT NULL);
    CREATE TABLE reviews (
      id INTEGER PRIMARY KEY,
      booking_id INTEGER NOT NULL,
      customer_id INTEGER NOT NULL,
      service_id INTEGER NOT NULL,
      rating INTEGER NOT NULL
    );

    INSERT INTO service_categories (id, name, is_active) VALUES (1, 'Kecantikan', 1);
    INSERT INTO services (id, category_id, name, slug, description, price, duration_minutes, duration_label, image_url, is_active, created_at, updated_at) VALUES
      (1, 1, 'Cuci Mobil', 'cuci-mobil', NULL, '150000.00', 60, NULL, NULL, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00'),
      (2, 1, 'Cuci Motor', 'cuci-motor', NULL, '75000.00', 45, NULL, NULL, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00'),
      (3, 1, 'Cuci Sepeda', 'cuci-sepeda', NULL, '50000.00', 30, NULL, NULL, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00');
    INSERT INTO bookings (id, service_id, status) VALUES
      (101,1,'completed'),(102,1,'completed'),(103,1,'completed'),(104,1,'completed'),(105,1,'completed'),
      (106,1,'pending'),(107,1,'cancelled'),
      (201,2,'completed'),(202,2,'completed'),(203,2,'completed'),
      (204,2,'pending'),(205,2,'pending'),(206,2,'cancelled');
    INSERT INTO reviews (id, booking_id, customer_id, service_id, rating) VALUES
      (1,101,1,1,5),(2,102,1,1,4),(3,103,1,1,5),(4,201,1,2,5),
      (5,106,1,1,1),(6,204,1,2,1);
  `);
});

afterEach(() => {
  db.close();
});

describe('layanan: statistik ringkas (list + detail)', () => {
  it('findServiceSummary hanya hitung completed, rating null tanpa ulasan, dan normalisasi string ke angka', async () => {
    const result = await findServiceSummary([1, 2, 3]);
    const byId = new Map(result.map((r) => [r.serviceId, r]));
    expect(byId.get(1)!.orderCount).toBe(5); // 7 booking total, 5 completed
    expect(byId.get(1)!.reviewCount).toBe(3);
    expect(byId.get(1)!.rating).toBeCloseTo(14 / 3);
    expect(byId.get(2)!.orderCount).toBe(3); // 6 booking total, 3 completed
    expect(byId.get(2)!.reviewCount).toBe(1);
    expect(byId.get(2)!.rating).toBe(5);
    expect(byId.get(3)!.orderCount).toBe(0);
    expect(byId.get(3)!.reviewCount).toBe(0);
    expect(byId.get(3)!.rating).toBeNull();
    for (const r of result) {
      expect(typeof r.rating).toBe(r.rating === null ? 'object' : 'number');
      expect(typeof r.reviewCount).toBe('number');
      expect(typeof r.orderCount).toBe('number');
    }
  });

  it('ulasan tidak menggandakan orderCount (completed vs pending/cancelled)', async () => {
    const response = fakeResponse();
    let nextError: unknown = null;
    await getServices(fakeRequest(), response.res as unknown as Response, nextOf((err) => {
      nextError = err;
    }));
    if (nextError) throw nextError;
    expect(response.res.status).toHaveBeenCalledWith(200);
    expect(response.res.json).toHaveBeenCalledTimes(1);
    const data = jsonData(response).data as ServiceData[];
    const byId = new Map(data.map((d) => [d.id, d]));
    expect(data).toHaveLength(3);
    expect(byId.get(1)!.orderCount).toBe(5); // tidak 7
    expect(byId.get(1)!.reviewCount).toBe(3); // orderCount tidak dikalikan ulasan
    expect(byId.get(2)!.orderCount).toBe(3); // completed saja, pending/cancelled diabaikan
    expect(byId.get(2)!.reviewCount).toBe(1);
    expect(byId.get(3)!.rating).toBeNull();
    expect(byId.get(3)!.reviewCount).toBe(0);
    expect(byId.get(3)!.orderCount).toBe(0);
  });

  it('pertahankan filter aktif/category/search dan urutan default name', async () => {
    const { res } = fakeResponse();
    await getServices(
      fakeRequest({ search: 'mobil', category: '1' }),
      res as unknown as Response,
      () => {},
    );
    const select = transport.statements.find(
      (statement) => statement.sql.startsWith('select') && statement.sql.includes('from `services`'),
    );
    expect(select).toBeDefined();
    expect(select!.sql).toContain('`services`.`is_active` = ?');
    expect(select!.sql).toContain('`service_categories`.`is_active` = ?');
    expect(select!.sql).toContain('`services`.`name` like ?');
    expect(select!.sql).toContain('`services`.`category_id` = ?');
    expect(select!.sql).toContain('order by `services`.`name` asc');
    expect(select!.params).toEqual([1, 1, '%mobil%', 1]);
  });

  it('detail mempertahankan orderCount dan rating tidak direset', async () => {
    const response = fakeResponse();
    let nextError: unknown = null;
    await getServiceDetail(
      fakeRequest({}, { id: '1' }),
      response.res as unknown as Response,
      nextOf((err) => {
        nextError = err;
      }),
    );
    if (nextError) throw nextError;
    const d = jsonData(response).data as DetailData;
    expect(d.orderCount).toBe(5);
    expect(d.reviewCount).toBe(3);
    expect(d.rating).toBeCloseTo(14 / 3);

    const response3 = fakeResponse();
    await getServiceDetail(
      fakeRequest({}, { id: '3' }),
      response3.res as unknown as Response,
      () => {},
    );
    const d3 = jsonData(response3).data as DetailData;
    expect(d3.rating).toBeNull();
    expect(d3.reviewCount).toBe(0);
    expect(d3.orderCount).toBe(0);
  });

  it('findServices mengembalikan DTO lengkap dengan urutan kolom yang benar', async () => {
    const services = await findServices({ search: null, categoryId: null, activeOnly: true });
    const service = services.find((s) => s.id === 1)!;
    expect(service.categoryName).toBe('Kecantikan');
    expect(service.name).toBe('Cuci Mobil');
    expect(service.price).toBe(150000);
    expect(service.durationMinutes).toBe(60);
    expect(service.isActive).toBe(1);
    expect(service.description).toBeNull();
    expect(service.imageUrl).toBeNull();
    expect(service.createdAt).toBeInstanceOf(Date);
    expect(service.updatedAt).toBeInstanceOf(Date);
    expect(service.createdAt.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(service.updatedAt.toISOString()).toBe('2026-01-01T00:00:00.000Z');
  });

  it('transport rowsAsArray mempertahankan urutan dua kolom bernama sama', () => {
    const [queryRows] = transport.query({
      sql: 'select 1 as name, 2 as name',
      rowsAsArray: true,
    });
    expect(queryRows).toEqual([[1, 2]]);

    const [executeRows] = transport.execute({
      sql: 'select 3 as name, 4 as name',
      rowsAsArray: true,
    });
    expect(executeRows).toEqual([[3, 4]]);

    const [objectRows] = transport.query('select 5 as name');
    expect(objectRows).toEqual([{ name: 5 }]);
  });

  it('count dan detail konsisten untuk layanan yang sama', async () => {
    const response = fakeResponse();
    let nextError: unknown = null;
    await getServices(fakeRequest(), response.res as unknown as Response, nextOf((err) => {
      nextError = err;
    }));
    if (nextError) throw nextError;
    const list = jsonData(response).data as ServiceData[];
    const byId = new Map(list.map((d) => [d.id, d]));

    const responseD = fakeResponse();
    let nextErrorD: unknown = null;
    await getServiceDetail(
      fakeRequest({}, { id: '2' }),
      responseD.res as unknown as Response,
      nextOf((err) => {
        nextErrorD = err;
      }),
    );
    if (nextErrorD) throw nextErrorD;
    const detail = jsonData(responseD).data as DetailData;

    expect(detail.orderCount).toBe(byId.get(2)!.orderCount);
    expect(detail.reviewCount).toBe(byId.get(2)!.reviewCount);
    expect(detail.rating).toBe(byId.get(2)!.rating);
  });
});
