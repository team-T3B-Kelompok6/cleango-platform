import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Pool } from 'mysql2/promise';
import { users } from '../src/models/users.js';
import { readQaConfig, assertQaInstance } from './helpers/qa-database.js';

type ClientConfig = Parameters<typeof import('../src/db/client.js').createDrizzleClient>[0];

function qaConfig(): ClientConfig {
  return readQaConfig();
}

describe.skipIf(process.env.RUN_DB_TESTS !== '1')('koneksi runtime Drizzle QA', () => {
  let pool: Pool | null = null;
  let database: typeof import('../src/config/database.js').database | null = null;
  let db: typeof import('../src/config/database.js').db | null = null;
  let closeDatabase: (() => Promise<void>) | null = null;

  beforeAll(async () => {
    qaConfig();
    const databaseModule = await import('../src/config/database.js');
    const poolModule = await import('../src/lib/db.js');
    database = databaseModule.database;
    db = databaseModule.db;
    closeDatabase = databaseModule.closeDatabase;
    pool = poolModule.pool;

    await assertQaInstance(pool);
  });

  afterAll(async () => {
    if (closeDatabase) {
      await closeDatabase();
    }
  });

  it('pool shim identik dengan database.$client dan db alias database', () => {
    expect(pool).not.toBeNull();
    expect(database).not.toBeNull();
    expect(db).not.toBeNull();
    expect(pool === database?.$client).toBe(true);
    expect(db === database).toBe(true);
  });

  it('builder select users limit 0 mengembalikan array kosong', async () => {
    if (!db) throw new Error('database belum tersedia');
    const rows = await db.select().from(users).limit(0);
    expect(rows).toEqual([]);
  });
});
