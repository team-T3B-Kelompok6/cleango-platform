import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import mysql, { type Connection } from 'mysql2/promise';
import { createDrizzleClient } from '../src/db/client.js';
import { createDrizzleUnitOfWork } from '../src/db/uow.js';
import { eq } from 'drizzle-orm';
import { int, mysqlTable } from 'drizzle-orm/mysql-core';
import {
  readQaConfig,
  assertQaInstance,
} from './helpers/qa-database.js';

const PROBE_TABLE = 'luxios_drizzle_probe';

const probeTable = mysqlTable(PROBE_TABLE, {
  id: int('id').primaryKey(),
  value: int('value').notNull(),
});

type ClientConfig = Parameters<typeof createDrizzleClient>[0];

function qaConfig(): ClientConfig {
  return readQaConfig();
}

describe.skipIf(process.env.RUN_DB_TESTS !== '1')('transaksi Drizzle QA', () => {
  let setupConn: Connection | null = null;
  let client: ReturnType<typeof createDrizzleClient> | null = null;
  // true hanya setelah identitas instance terverifikasi dan CREATE TABLE berhasil
  let fixtureCreated = false;

  async function closeResources(): Promise<void> {
    const conn = setupConn;
    const drizzle = client;
    setupConn = null;
    client = null;
    try {
      if (drizzle) await drizzle.close();
    } finally {
      if (conn) await conn.end();
    }
  }

  function dbKlien() {
    if (!client) throw new Error('klien QA belum tersedia');
    return client.db;
  }

  beforeAll(async () => {
    try {
      const cfg = qaConfig();
      setupConn = await mysql.createConnection(cfg);
      await assertQaInstance(setupConn);
      await setupConn.execute(
        `CREATE TABLE IF NOT EXISTS ${PROBE_TABLE} (id INT PRIMARY KEY, value INT NOT NULL)`
      );
      fixtureCreated = true;
      client = createDrizzleClient(cfg);
    } catch (error) {
      try {
        await closeResources();
      } finally {
        // beforeAll gagal: resource ditutup, tidak ada DROP
        throw error;
      }
    }
  });

  beforeEach(async () => {
    if (!client) throw new Error('klien QA belum tersedia');
    await client.db.delete(probeTable);
    await client.db.insert(probeTable).values([
      { id: 1, value: 10 },
      { id: 2, value: 20 },
    ]);
  });

  afterAll(async () => {
    try {
      if (fixtureCreated && setupConn) {
        try {
          await setupConn.execute(`DROP TABLE IF EXISTS ${PROBE_TABLE}`);
        } finally {
          fixtureCreated = false;
        }
      }
    } finally {
      await closeResources();
    }
  });

  function buatUOW() {
    if (!client) throw new Error('klien QA belum tersedia');
    return createDrizzleUnitOfWork(client.db, (tx) => ({
      first: {
        set: (value: number) => tx.update(probeTable).set({ value }).where(eq(probeTable.id, 1)),
      },
      second: {
        set: (value: number) => tx.update(probeTable).set({ value }).where(eq(probeTable.id, 2)),
      },
    }));
  }

  it('commit menyimpan perubahan dua repositori dalam satu transaksi', async () => {
    const uow = buatUOW();
    const result = await uow.run(async (scope) => {
      await scope.first.set(100);
      await scope.second.set(200);
      return 'ok';
    });
    expect(result).toBe('ok');
    const baris = await dbKlien().select().from(probeTable).orderBy(probeTable.id);
    expect(baris.map((b) => b.value)).toEqual([100, 200]);
  });

  it('rollback mengembalikan nilai baseline saat gagal', async () => {
    const uow = buatUOW();
    const error = new Error('transaksi dibatalkan');
    await expect(
      uow.run(async (scope) => {
        await scope.first.set(777);
        await scope.second.set(888);
        throw error;
      })
    ).rejects.toBe(error);
    const baris = await dbKlien().select().from(probeTable).orderBy(probeTable.id);
    expect(baris.map((b) => b.value)).toEqual([10, 20]);
  });

  it('menyebarkan error asli dan mengembalikan nilai callback', async () => {
    const uow = buatUOW();
    const error = new Error('gagal sengaja');
    await expect(
      uow.run(async (scope) => {
        await scope.first.set(5);
        throw error;
      })
    ).rejects.toBe(error);
    const kembali = await uow.run(async (scope) => {
      await scope.first.set(5);
      return 'hasil';
    });
    expect(kembali).toBe('hasil');
  });
});
