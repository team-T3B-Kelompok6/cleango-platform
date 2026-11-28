import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import type { FieldPacket } from 'mysql2';
import { PoolConnection } from 'mysql2/promise';
import { sql } from 'drizzle-orm';
import { leaseConnection } from '../src/db/connection-lease.js';
import { withBookingCapacityLock } from '../src/services/booking-capacity-lock.service.js';
import {
  BOOKING_CAPACITY_LOCK_NAME,
  BOOKING_CAPACITY_LOCK_TIMEOUT_SECONDS,
} from '../src/types/booking-capacity-lock.js';

type rows2D = unknown[][];

type QueryRecord = { sql: string; params: unknown[] };
type DoneCallback = (error: Error | null, rows: rows2D, fields: FieldPacket[]) => void;
type QueryArgs = unknown[] | Record<string, unknown> | string | number | null | undefined;

class FakeTransport {
  rows: rows2D = [[1]];
  fields: FieldPacket[] = [];
  queries: QueryRecord[] = [];
  acquireResult: rows2D = [[1]];
  releaseResult: rows2D = [[1]];
  releaseError: Error | null = null;

  rowsFor(sql: string): rows2D {
    if (/GET_LOCK/i.test(sql)) return this.acquireResult;
    if (/RELEASE_LOCK/i.test(sql)) {
      if (this.releaseError) throw this.releaseError;
      return this.releaseResult;
    }
    return this.rows;
  }
}

function ambilSql(target: unknown): string {
  if (typeof target === 'string') return target;
  if (typeof target === 'object' && target !== null && 'sql' in target) {
    const sqlText = target.sql;
    return typeof sqlText === 'string' ? sqlText : '';
  }
  return '';
}

class FakeCoreConnection extends EventEmitter {
  readonly config = { trace: false };
  releaseCount = 0;
  destroyCount = 0;

  constructor(private readonly transport: FakeTransport) {
    super();
  }

  query(target: unknown, values: QueryArgs, callback: DoneCallback): void;
  query(target: unknown, callback: DoneCallback): void;
  query(
    target: unknown,
    valuesOrCallback: QueryArgs | DoneCallback,
    maybeCallback?: DoneCallback,
  ): void {
    const callback = typeof valuesOrCallback === 'function' ? valuesOrCallback : maybeCallback;
    const values = typeof valuesOrCallback === 'function' ? undefined : valuesOrCallback;
    this.run(target, values, callback);
  }

  execute(target: unknown, values: QueryArgs, callback: DoneCallback): void;
  execute(target: unknown, callback: DoneCallback): void;
  execute(
    target: unknown,
    valuesOrCallback: QueryArgs | DoneCallback,
    maybeCallback?: DoneCallback,
  ): void {
    const callback = typeof valuesOrCallback === 'function' ? valuesOrCallback : maybeCallback;
    const values = typeof valuesOrCallback === 'function' ? undefined : valuesOrCallback;
    this.run(target, values, callback);
  }

  private run(target: unknown, values: QueryArgs, callback: DoneCallback | undefined): void {
    const sqlText = ambilSql(target);
    const params = Array.isArray(values) ? values : [];
    this.transport.queries.push({ sql: sqlText, params });
    if (!callback) return;
    try {
      callback(null, this.transport.rowsFor(sqlText), this.transport.fields);
    } catch (error) {
      callback(error instanceof Error ? error : new Error(String(error)), [], []);
    }
  }

  release(): void {
    this.releaseCount += 1;
  }

  destroy(): void {
    this.destroyCount += 1;
  }
}

class FakePoolConnection extends PoolConnection {
  constructor(core: FakeCoreConnection) {
    super();
    Object.defineProperty(this, 'connection', {
      value: core,
      configurable: true,
      writable: true,
    });
  }
}

function sumberDari(transport: FakeTransport) {
  const core = new FakeCoreConnection(transport);
  const connection = new FakePoolConnection(core);
  return { core, connection, source: { getConnection: async () => connection } };
}

function sqls(transport: FakeTransport): string[] {
  return transport.queries.map((query) => query.sql);
}

describe('connection lease dan booking capacity lock', () => {
  it('satu koneksi: acquire, begin, work, commit, release lock, release koneksi', async () => {
    const transport = new FakeTransport();
    const { core, source } = sumberDari(transport);

    const hasil = await withBookingCapacityLock(async (tx) => {
      const rows = await tx.select({ ok: sql<number>`1` }).from(sql`dual`);
      return rows[0]?.ok ?? 0;
    }, source);

    expect(hasil).toEqual({ ok: true, value: 1 });
    const daftarSql = sqls(transport);
    expect(daftarSql[0]).toContain('GET_LOCK');
    expect(daftarSql[1]).toBe('begin');
    expect(daftarSql[2]).toContain('from dual');
    expect(daftarSql[3]).toBe('commit');
    expect(daftarSql[4]).toContain('RELEASE_LOCK');
    expect(transport.queries[0]?.params).toEqual([
      BOOKING_CAPACITY_LOCK_NAME,
      BOOKING_CAPACITY_LOCK_TIMEOUT_SECONDS,
    ]);
    expect(core.releaseCount).toBe(1);
    expect(core.destroyCount).toBe(0);
  });

  it('callback gagal: rollback sesudah begin, release lock, error asli tetap keluar', async () => {
    const transport = new FakeTransport();
    const { core, source } = sumberDari(transport);
    const errorBisnis = new Error('bisnis gagal');

    await expect(
      withBookingCapacityLock(async () => {
        throw errorBisnis;
      }, source),
    ).rejects.toBe(errorBisnis);

    const daftarSql = sqls(transport);
    const rollback = daftarSql.findIndex((text) => text === 'rollback');
    const release = daftarSql.findIndex((text) => text.includes('RELEASE_LOCK'));
    expect(rollback).toBeGreaterThan(daftarSql.indexOf('begin'));
    expect(release).toBeGreaterThan(rollback);
    expect(core.releaseCount).toBe(1);
    expect(core.destroyCount).toBe(0);
  });

  it('release lock gagal: koneksi di-destroy dan hasil bisnis tidak tertutup', async () => {
    const transport = new FakeTransport();
    transport.releaseError = new Error('release lock gagal');
    const { core, source } = sumberDari(transport);

    const hasil = await withBookingCapacityLock(async () => 'ok', source);

    expect(hasil).toEqual({ ok: true, value: 'ok' });
    expect(core.destroyCount).toBe(1);
    expect(core.releaseCount).toBe(0);
  });

  it('release lock mengembalikan false: koneksi di-destroy dan hasil bisnis tidak tertutup', async () => {
    const transport = new FakeTransport();
    transport.releaseResult = [[0]];
    const { core, source } = sumberDari(transport);

    const hasil = await withBookingCapacityLock(async () => 'ok', source);

    expect(hasil).toEqual({ ok: true, value: 'ok' });
    expect(core.destroyCount).toBe(1);
    expect(core.releaseCount).toBe(0);
  });

  it('release lock false saat callback gagal: error asli keluar dan koneksi di-destroy', async () => {
    const transport = new FakeTransport();
    transport.releaseResult = [[0]];
    const { core, source } = sumberDari(transport);
    const errorBisnis = new Error('bisnis gagal');

    await expect(
      withBookingCapacityLock(async () => {
        throw errorBisnis;
      }, source),
    ).rejects.toBe(errorBisnis);

    expect(core.destroyCount).toBe(1);
    expect(core.releaseCount).toBe(0);
  });

  it('release lock throw saat callback gagal: error asli keluar dan koneksi di-destroy', async () => {
    const transport = new FakeTransport();
    transport.releaseError = new Error('release lock gagal');
    const { core, source } = sumberDari(transport);
    const errorBisnis = new Error('bisnis gagal');

    await expect(
      withBookingCapacityLock(async () => {
        throw errorBisnis;
      }, source),
    ).rejects.toBe(errorBisnis);

    expect(core.destroyCount).toBe(1);
    expect(core.releaseCount).toBe(0);
  });

  it('lock tidak tersedia: callback tidak dipanggil dan koneksi tetap dilepas', async () => {
    const transport = new FakeTransport();
    transport.acquireResult = [[0]];
    const { core, source } = sumberDari(transport);
    let dipanggil = false;

    const hasil = await withBookingCapacityLock(async () => {
      dipanggil = true;
      return 'tidak boleh';
    }, source);

    expect(hasil).toEqual({ ok: false, reason: 'LOCK_UNAVAILABLE' });
    expect(dipanggil).toBe(false);
    expect(sqls(transport)).toHaveLength(1);
    expect(core.releaseCount).toBe(1);
    expect(core.destroyCount).toBe(0);
  });

  it('lease dispose berulang hanya satu release; destroy sesudah release diabaikan', async () => {
    const transport = new FakeTransport();
    const { core, source } = sumberDari(transport);
    const lease = await leaseConnection(source);

    lease.dispose();
    expect(core.releaseCount).toBe(1);
    expect(core.destroyCount).toBe(0);

    lease.dispose();
    expect(core.releaseCount).toBe(1);

    lease.destroy();
    expect(core.destroyCount).toBe(0);
    expect(core.releaseCount).toBe(1);
  });

  it('lease destroy hanya satu kali; release sesudah destroy diabaikan', async () => {
    const transport = new FakeTransport();
    const { core, source } = sumberDari(transport);
    const lease = await leaseConnection(source);

    lease.destroy();
    expect(core.destroyCount).toBe(1);
    expect(core.releaseCount).toBe(0);

    lease.destroy();
    expect(core.destroyCount).toBe(1);

    lease.release();
    lease.dispose();
    expect(core.releaseCount).toBe(0);
    expect(core.destroyCount).toBe(1);
  });

  it('acquire gagal membuat error: koneksi di-destroy karena status lock tidak diketahui', async () => {
    const transport = new FakeTransport();
    const { core, source } = sumberDari(transport);
    const errorQuery = new Error('query lock gagal');
    transport.rowsFor = () => {
      throw errorQuery;
    };
    let dipanggil = false;

    await expect(
      withBookingCapacityLock(async () => {
        dipanggil = true;
        return 'ok';
      }, source),
    ).rejects.toThrow('Failed query');

    expect(dipanggil).toBe(false);
    expect(core.destroyCount).toBe(1);
    expect(core.releaseCount).toBe(0);
  });
});
