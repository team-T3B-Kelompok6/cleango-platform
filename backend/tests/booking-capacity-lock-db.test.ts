import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import mysql from 'mysql2/promise';
import type { Connection, Pool } from 'mysql2/promise';
import type { RowDataPacket } from 'mysql2';
import { faqs } from '../src/models/faqs.js';
import type { LeasedTransaction } from '../src/types/connection-lease.js';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

const enabled = process.env.RUN_DB_TESTS === '1';
const suite = enabled ? describe : describe.skip;

type WithLock = (typeof import('../src/services/booking-capacity-lock.service.js'))['withBookingCapacityLock'];
type LeaseConnection = (typeof import('../src/db/connection-lease.js'))['leaseConnection'];
type AcquireLock = (typeof import('../src/repositories/booking-capacity-lock.repository.js'))['acquireBookingCapacityLock'];
type ReleaseLock = (typeof import('../src/repositories/booking-capacity-lock.repository.js'))['releaseBookingCapacityLock'];

function barrier(): { promise: Promise<void>; release: () => void } {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

async function sisipkanFaq(
  tx: LeasedTransaction,
  nilai: { question: string; viewCount: number; sortOrder: number },
): Promise<number> {
  const [header] = await tx.insert(faqs).values({
    question: nilai.question,
    answer: 'jawaban QA sementara',
    viewCount: nilai.viewCount,
    sortOrder: nilai.sortOrder,
    isActive: true,
  });
  return Number(header.insertId);
}

async function bacaFaq(
  connection: Connection,
  id: number,
): Promise<{ question: string; viewCount: number; sortOrder: number } | null> {
  const [rows] = await connection.query<RowDataPacket[]>(
    'SELECT question, view_count, sort_order FROM faqs WHERE id = ?',
    [id],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    question: String(row.question),
    viewCount: Number(row.view_count),
    sortOrder: Number(row.sort_order),
  };
}

suite('booking capacity lock QA (RUN_DB_TESTS=1)', () => {
  let setupConn: Connection | null = null;
  let poolA: Pool | null = null;
  let poolB: Pool | null = null;
  let withLock: WithLock | null = null;
  let leaseConnection: LeaseConnection | null = null;
  let acquireLock: AcquireLock | null = null;
  let releaseLock: ReleaseLock | null = null;
  const idsDibuat = new Set<number>();

  function klienA(): Pool {
    if (!poolA) throw new Error('pool A QA belum tersedia');
    return poolA;
  }

  function klienB(): Pool {
    if (!poolB) throw new Error('pool B QA belum tersedia');
    return poolB;
  }

  async function tutupSemua(): Promise<void> {
    const hasil = await Promise.allSettled([
      poolA ? poolA.end() : Promise.resolve(),
      poolB ? poolB.end() : Promise.resolve(),
      setupConn ? setupConn.end() : Promise.resolve(),
    ]);
    poolA = null;
    poolB = null;
    setupConn = null;
    const gagal = hasil.find(
      (item): item is PromiseRejectedResult => item.status === 'rejected',
    );
    if (gagal) throw gagal.reason;
  }

  beforeAll(async () => {
    try {
      const cfg = readQaConfig();
      setupConn = await mysql.createConnection(cfg);
      await assertQaInstance(setupConn);
      poolA = mysql.createPool(cfg);
      poolB = mysql.createPool(cfg);
      if (poolA === poolB) {
        throw new Error('pool A dan pool B QA harus dua pool berbeda');
      }
      await assertQaInstance(poolA);
      await assertQaInstance(poolB);

      const service = await import('../src/services/booking-capacity-lock.service.js');
      const lease = await import('../src/db/connection-lease.js');
      const repository = await import('../src/repositories/booking-capacity-lock.repository.js');
      withLock = service.withBookingCapacityLock;
      leaseConnection = lease.leaseConnection;
      acquireLock = repository.acquireBookingCapacityLock;
      releaseLock = repository.releaseBookingCapacityLock;
    } catch (error) {
      try {
        await tutupSemua();
      } catch (closeError) {
        throw new AggregateError(
          [error, closeError],
          'setup QA gagal dan penutupan koneksi juga gagal',
        );
      }
      throw error;
    }
  });

  afterEach(async () => {
    if (!setupConn) throw new Error('koneksi setup QA belum tersedia');
    for (const id of idsDibuat) {
      await setupConn.execute('DELETE FROM faqs WHERE id = ?', [id]);
    }
    idsDibuat.clear();
  });

  afterAll(async () => {
    let closeError: unknown;
    try {
      await tutupSemua();
    } catch (error) {
      closeError = error;
    }

    try {
      const config = await import('../src/config/database.js');
      await config.closeDatabase();
    } catch {
      // config/database hanya dipakai bila env QA tersedia.
    }

    if (closeError) throw closeError;
  });

  it('commit menyimpan DML Drizzle di dalam lock', async () => {
    const question = `qa-lease-${randomUUID()}`;
    const hasil = await withLock!(async (tx) => {
      const id = await sisipkanFaq(tx, { question, viewCount: 42, sortOrder: 7 });
      idsDibuat.add(id);
      return id;
    }, klienA());

    expect(hasil.ok).toBe(true);
    if (!hasil.ok) throw new Error('lock tidak tersedia');
    expect(await bacaFaq(setupConn!, hasil.value)).toEqual({
      question,
      viewCount: 42,
      sortOrder: 7,
    });
  });

  it('rollback membuang DML dan menyebarkan error asli', async () => {
    const errorBisnis = new Error('rollback sengaja');
    let id = 0;
    await expect(
      withLock!(async (tx) => {
        id = await sisipkanFaq(tx, {
          question: `qa-lease-${randomUUID()}`,
          viewCount: 7,
          sortOrder: 2,
        });
        idsDibuat.add(id);
        throw errorBisnis;
      }, klienA()),
    ).rejects.toBe(errorBisnis);

    expect(await bacaFaq(setupConn!, id)).toBeNull();
  });

  it('lock global menahan koneksi kedua sampai dilepas', async () => {
    const aTerkunci = barrier();
    const aBolehSelesai = barrier();
    let txA: Promise<unknown> | null = null;

    try {
      txA = withLock!(async () => {
        aTerkunci.release();
        await aBolehSelesai.promise;
        return 'a';
      }, klienA());

      await aTerkunci.promise;

      const hasilB = await withLock!(async () => 'b', klienB());
      expect(hasilB).toEqual({ ok: false, reason: 'LOCK_UNAVAILABLE' });

      aBolehSelesai.release();
      await txA;

      const lease = await leaseConnection!(klienB());
      try {
        expect(await acquireLock!(lease.db)).toBe(true);
        expect(await releaseLock!(lease.db)).toBe(true);
      } finally {
        lease.dispose();
      }
    } finally {
      aBolehSelesai.release();
      await txA?.catch(() => undefined);
    }
  }, 15000);

  it('lock dilepas sesudah transaksi; koneksi lain bisa mengakuisisi', async () => {
    const question = `qa-lease-${randomUUID()}`;
    const hasil = await withLock!(async (tx) => {
      const id = await sisipkanFaq(tx, { question, viewCount: 9, sortOrder: 3 });
      idsDibuat.add(id);
      return 'ok';
    }, klienA());
    expect(hasil).toEqual({ ok: true, value: 'ok' });

    const lease = await leaseConnection!(klienB());
    try {
      expect(await acquireLock!(lease.db)).toBe(true);
      expect(await releaseLock!(lease.db)).toBe(true);
    } finally {
      lease.dispose();
    }
  });
});
