import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import mysql, { type Connection } from 'mysql2/promise';
import { eq, sql } from 'drizzle-orm';
import { int, mysqlTable } from 'drizzle-orm/mysql-core';
import { createDrizzleClient } from '../src/db/client.js';
import { createDrizzleUnitOfWork } from '../src/db/uow.js';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

const LOCK_TABLE = 'luxios_drizzle_lock_probe';
const MYSQL_ERRNO_LOCK_NOWAIT = 3572;

const lockTable = mysqlTable(LOCK_TABLE, {
  id: int('id').primaryKey(),
  value: int('value').notNull(),
});

type DrizzleClient = ReturnType<typeof createDrizzleClient>;
type DrizzleDb = DrizzleClient['db'];
type DrizzleTx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];

function barrier(): { promise: Promise<void>; release: () => void } {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

// error mysql2/drizzle dapat dibungkus; telusuri cause terbatas dan kumpulkan errno MySQL
function errnosDari(error: unknown, kedalaman = 5): number[] {
  const errnos: number[] = [];
  let current: unknown = error;
  for (let i = 0; i < kedalaman; i += 1) {
    if (!current || typeof current !== 'object') break;
    const errno = (current as { errno?: unknown }).errno;
    if (typeof errno === 'number') errnos.push(errno);
    current = (current as { cause?: unknown }).cause;
  }
  return errnos;
}

async function sessionIdRepository(tx: DrizzleTx): Promise<number> {
  const rows = await tx
    .select({ sessionId: sql<number>`CONNECTION_ID()` })
    .from(lockTable)
    .where(eq(lockTable.id, 1));
  const sessionId = rows[0]?.sessionId;
  if (typeof sessionId !== 'number') {
    throw new Error('CONNECTION_ID() tidak mengembalikan number');
  }
  return sessionId;
}

describe.skipIf(process.env.RUN_DB_TESTS !== '1')('locking Drizzle QA', () => {
  let setupConn: Connection | null = null;
  let clientA: DrizzleClient | null = null;
  let clientB: DrizzleClient | null = null;
  let fixtureCreated = false;

  function klienA(): DrizzleClient {
    if (!clientA) throw new Error('klien A QA belum tersedia');
    return clientA;
  }

  function klienB(): DrizzleClient {
    if (!clientB) throw new Error('klien B QA belum tersedia');
    return clientB;
  }

  // semua penutupan dicoba; kegagalan pertama tetap dilaporkan setelah sisanya selesai
  async function tutupSemua(): Promise<void> {
    const hasil = await Promise.allSettled([
      clientA ? clientA.close() : Promise.resolve(),
      clientB ? clientB.close() : Promise.resolve(),
      setupConn ? setupConn.end() : Promise.resolve(),
    ]);
    clientA = null;
    clientB = null;
    setupConn = null;
    const gagal = hasil.find(
      (item): item is PromiseRejectedResult => item.status === 'rejected'
    );
    if (gagal) throw gagal.reason;
  }

  beforeAll(async () => {
    try {
      const cfg = readQaConfig();
      setupConn = await mysql.createConnection(cfg);
      await assertQaInstance(setupConn);
      await setupConn.execute(
        `CREATE TABLE IF NOT EXISTS ${LOCK_TABLE} (id INT PRIMARY KEY, value INT NOT NULL)`
      );
      fixtureCreated = true;
      clientA = createDrizzleClient(cfg);
      clientB = createDrizzleClient(cfg);
    } catch (error) {
      try {
        await tutupSemua();
      } catch (closeError) {
        throw new AggregateError(
          [error, closeError],
          'setup QA gagal dan penutupan koneksi juga gagal'
        );
      }
      throw error;
    }
  });

  beforeEach(async () => {
    const db = klienA().db;
    await db.delete(lockTable);
    await db.insert(lockTable).values([
      { id: 1, value: 10 },
      { id: 2, value: 20 },
    ]);
  });

  afterAll(async () => {
    let ddlError: unknown;
    try {
      if (fixtureCreated && setupConn) {
        try {
          await setupConn.execute(`DROP TABLE IF EXISTS ${LOCK_TABLE}`);
        } finally {
          fixtureCreated = false;
        }
      }
    } catch (error) {
      ddlError = error;
    }
    try {
      await tutupSemua();
    } catch (closeError) {
      if (ddlError) {
        throw new AggregateError(
          [ddlError, closeError],
          'DROP fixture QA gagal dan penutupan koneksi juga gagal'
        );
      }
      throw closeError;
    }
    if (ddlError) throw ddlError;
  });

  it('dua repository satu UOW memakai sesi MySQL yang sama', async () => {
    const uow = createDrizzleUnitOfWork(klienA().db, (tx) => ({
      repoA: { sessionId: () => sessionIdRepository(tx) },
      repoB: { sessionId: () => sessionIdRepository(tx) },
    }));

    const hasil = await uow.run(async (scope) => {
      const a = await scope.repoA.sessionId();
      const b = await scope.repoB.sessionId();
      return { a, b };
    });

    expect(Number.isInteger(hasil.a)).toBe(true);
    expect(hasil.a).toBe(hasil.b);
  });

  it('NOWAIT B ditolak selama A memegang lock, lalu B mendapat lock sesudah A commit', async () => {
    const aTerkunci = barrier();
    const aBolehSelesai = barrier();
    let txA: Promise<unknown> | null = null;

    try {
      txA = klienA().db.transaction(async (tx) => {
        await tx
          .select({ value: lockTable.value })
          .from(lockTable)
          .where(eq(lockTable.id, 1))
          .for('update');
        aTerkunci.release();
        await aBolehSelesai.promise;
        await tx.update(lockTable).set({ value: 111 }).where(eq(lockTable.id, 1));
      });

      await Promise.race([
        aTerkunci.promise,
        txA.then(() => {
          throw new Error('Transaksi A selesai sebelum sinyal lock');
        }),
      ]);

      let errorB: unknown;
      try {
        await klienB().db.transaction(async (tx) => {
          await tx
            .select({ value: lockTable.value })
            .from(lockTable)
            .where(eq(lockTable.id, 1))
            .for('update', { noWait: true });
        });
      } catch (error) {
        errorB = error;
      }

      expect(errorB).toBeDefined();
      expect(errnosDari(errorB)).toContain(MYSQL_ERRNO_LOCK_NOWAIT);

      aBolehSelesai.release();
      await txA;

      const nilai = await klienB().db.transaction(async (tx) => {
        const rows = await tx
          .select({ value: lockTable.value })
          .from(lockTable)
          .where(eq(lockTable.id, 1))
          .for('update', { noWait: true });
        return rows[0]?.value;
      });
      expect(nilai).toBe(111);
    } finally {
      aBolehSelesai.release();
      await txA?.catch(() => undefined);
    }
  });

  it('rollback A melepas lock tanpa menyimpan perubahan', async () => {
    const errorA = new Error('rollback sengaja');

    await expect(
      klienA().db.transaction(async (tx) => {
        await tx
          .select({ value: lockTable.value })
          .from(lockTable)
          .where(eq(lockTable.id, 1))
          .for('update');
        await tx.update(lockTable).set({ value: 999 }).where(eq(lockTable.id, 1));
        throw errorA;
      })
    ).rejects.toBe(errorA);

    const nilai = await klienB().db.transaction(async (tx) => {
      const rows = await tx
        .select({ value: lockTable.value })
        .from(lockTable)
        .where(eq(lockTable.id, 1))
        .for('update', { noWait: true });
      return rows[0]?.value;
    });
    expect(nilai).toBe(10);
  });
});
