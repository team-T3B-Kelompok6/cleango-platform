import { beforeEach, describe, expect, it, vi } from 'vitest';

// Transport sintetis: SQL dibentuk Drizzle mysql2 sungguhan di atas connection pool palsu.
const harness = vi.hoisted(() => {
  const statements: Array<{ sql: string; params: unknown[] }> = [];
  const state = {
    statements,
    begins: 0,
    commits: 0,
    rollbacks: 0,
    releases: 0,
    poolQueries: 0,
    rows: [] as unknown[][],
  };

  function respond(sql: string, params: unknown[]): [unknown, unknown] {
    statements.push({ sql, params });
    if (/^begin/i.test(sql)) {
      state.begins += 1;
      return [{}, undefined];
    }
    if (/^commit/i.test(sql)) {
      state.commits += 1;
      return [{}, undefined];
    }
    if (/^rollback/i.test(sql)) {
      state.rollbacks += 1;
      return [{}, undefined];
    }
    if (/^insert/i.test(sql)) {
      return [{ insertId: 7, affectedRows: 1 }, undefined];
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
    release() {
      state.releases += 1;
    },
    end() {},
  };

  const pool = {
    async getConnection() {
      return connection;
    },
    async query(query: { sql: string } | string, params: unknown[] = []) {
      state.poolQueries += 1;
      return respond(sqlOf(query), params);
    },
    async execute(sql: string, params: unknown[] = []) {
      state.poolQueries += 1;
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
  insertPlatformService,
  updatePlatformService,
} from '../src/modules/catalog/platform-service.model.js';

beforeEach(() => {
  harness.state.statements.length = 0;
  harness.state.begins = 0;
  harness.state.commits = 0;
  harness.state.rollbacks = 0;
  harness.state.releases = 0;
  harness.state.poolQueries = 0;
  harness.state.rows = [];
});

describe('service category resource boundary', () => {
  it('does not accept a FAQ category when adding a service', async () => {
    await expect(
      insertPlatformService({
        name: 'Tes layanan',
        category: 'Kantor',
        duration: '2 jam',
        durationMinutes: 120,
        price: 100000,
        description: 'Data uji',
        imageUrl: null,
        active: true,
        features: [],
      }),
    ).rejects.toThrow('CATEGORY_NOT_FOUND');

    const { statements, begins, commits, rollbacks, releases, poolQueries } =
      harness.state;
    const categorySelect = statements.find((statement) =>
      statement.sql.startsWith('select'),
    );
    expect(categorySelect?.sql).toContain('from `service_categories`');
    expect(categorySelect?.sql).toContain('`resource` = ?');
    expect(categorySelect?.params).toEqual(['Kantor', 'services', true, 1]);

    expect(
      statements.some((statement) => /^insert/i.test(statement.sql)),
    ).toBe(false);
    // Transaksi berjalan pada connection yang dilepas pool, bukan pada pool.
    expect(begins).toBe(1);
    expect(rollbacks).toBe(1);
    expect(commits).toBe(0);
    expect(releases).toBe(1);
    expect(poolQueries).toBe(0);
  });

  it('rolls back and returns null when the service is missing', async () => {
    harness.state.rows = [];

    await expect(
      updatePlatformService(999, { name: 'Tidak ada' }),
    ).resolves.toBeNull();

    const { statements, begins, commits, rollbacks, releases, poolQueries } =
      harness.state;
    const existsSelect = statements.find((statement) =>
      statement.sql.startsWith('select'),
    );
    expect(existsSelect?.sql).toContain('from `services`');
    expect(existsSelect?.params).toEqual([999, 1]);

    expect(
      statements.some((statement) =>
        /^(insert|update|delete)/i.test(statement.sql),
      ),
    ).toBe(false);
    expect(begins).toBe(1);
    expect(rollbacks).toBe(1);
    expect(commits).toBe(0);
    expect(releases).toBe(1);
    expect(poolQueries).toBe(0);
  });
});
