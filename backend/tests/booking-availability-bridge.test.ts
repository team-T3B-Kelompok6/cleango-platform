import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import type { FieldPacket } from 'mysql2';
import { PoolConnection } from 'mysql2/promise';
import {
  BOOKING_CAPACITY_LOCK_NAME,
  BOOKING_CAPACITY_LOCK_TIMEOUT_SECONDS,
} from '../src/types/booking-capacity-lock.js';
import {
  acquireCapacityLock,
  addDays,
  BOOKING_SLOTS,
  capacityBoard,
  expireExpiredAwaitingBookings,
  isLockConflict,
  listAvailability,
  releaseCapacityConnection,
  slotUsage,
} from '../src/modules/booking/booking-availability.js';

type QueryRecord = { sql: string; params: unknown[] };

const ambilSql = (target: unknown): string => {
  if (typeof target === 'string') return target;
  if (typeof target === 'object' && target !== null && 'sql' in target) {
    const nilai = (target as { sql?: unknown }).sql;
    return typeof nilai === 'string' ? nilai : '';
  }
  return '';
};

const poolMock = vi.hoisted(() => {
  const state: { queries: { sql: string; params: unknown[] }[]; rows: unknown[][] } = {
    queries: [],
    rows: [['08:00', 2]],
  };
  return {
    state,
    query(target: unknown, values: unknown) {
      const sql =
        typeof target === 'string'
          ? target
          : String((target as { sql?: unknown } | null)?.sql ?? '');
      state.queries.push({ sql, params: Array.isArray(values) ? values : [] });
      return Promise.resolve([state.rows, []]);
    },
  };
});

vi.mock('../src/lib/db.js', () => ({ pool: poolMock }));

class FakeTransport {
  queries: QueryRecord[] = [];
  fields: FieldPacket[] = [];
  rows: unknown[][] = [[2]];
  expiredRows: unknown[][] = [];
  acquireResult: unknown[][] = [[1]];
  releaseResult: unknown[][] = [[1]];
  releaseError: Error | null = null;

  rowsFor(sql: string): unknown[][] {
    if (/GET_LOCK/i.test(sql)) return this.acquireResult;
    if (/RELEASE_LOCK/i.test(sql)) {
      if (this.releaseError) throw this.releaseError;
      return this.releaseResult;
    }
    if (/hold_until/i.test(sql)) return this.expiredRows;
    if (/TIME_FORMAT/i.test(sql)) return [['10:00']];
    if (/TIMESTAMPDIFF/i.test(sql)) return [[600, 60]];
    if (/from `services`/i.test(sql)) return [[1, 120]];
    if (/from `cleaners`/i.test(sql)) return this.rows;
    return this.rows;
  }
}

class FakeCoreConnection extends EventEmitter {
  releaseCount = 0;
  destroyCount = 0;
  beginCount = 0;
  commitCount = 0;
  rollbackCount = 0;

  constructor(private readonly transport: FakeTransport) {
    super();
  }

  private run(target: unknown, values: unknown): Promise<[unknown[][], FieldPacket[]]> {
    const sql = ambilSql(target);
    this.transport.queries.push({
      sql,
      params: Array.isArray(values) ? values : [],
    });
    try {
      return Promise.resolve([this.transport.rowsFor(sql), this.transport.fields]);
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  query(target: unknown, values?: unknown) {
    return this.run(target, values);
  }

  execute(target: unknown, values?: unknown) {
    return this.run(target, values);
  }

  beginTransaction() {
    this.beginCount += 1;
    return Promise.resolve();
  }

  commit() {
    this.commitCount += 1;
    return Promise.resolve();
  }

  rollback() {
    this.rollbackCount += 1;
    return Promise.resolve();
  }

  release() {
    this.releaseCount += 1;
  }

  destroy() {
    this.destroyCount += 1;
  }
}

class FakePoolConnection extends PoolConnection {
  constructor(private readonly core: FakeCoreConnection) {
    super();
    Object.defineProperty(this, 'connection', {
      value: core,
      configurable: true,
      writable: true,
    });
  }

  query(target: unknown, values?: unknown) {
    return this.core.query(target, values);
  }

  execute(target: unknown, values?: unknown) {
    return this.core.execute(target, values);
  }

  beginTransaction() {
    return this.core.beginTransaction();
  }

  commit() {
    return this.core.commit();
  }

  rollback() {
    return this.core.rollback();
  }

  release() {
    this.core.release();
  }

  destroy() {
    this.core.destroy();
  }
}

function buatKoneksi(transport: FakeTransport) {
  const core = new FakeCoreConnection(transport);
  return { core, connection: new FakePoolConnection(core) };
}

describe('booking availability bridge', () => {
  it('memakai koneksi caller yang sama untuk semua query dan tidak membuka pool/BEGIN', async () => {
    const transport = new FakeTransport();
    const { core, connection } = buatKoneksi(transport);
    poolMock.state.queries.length = 0;

    const board = await capacityBoard(connection, '2032-01-01', 60);

    expect(board.capacity).toBe(2);
    expect(transport.queries).toHaveLength(2);
    expect(transport.queries[0]?.sql).toContain('from `cleaners`');
    expect(transport.queries[1]?.sql).toContain('TIMESTAMPDIFF');
    expect(core.beginCount).toBe(0);
    expect(core.commitCount).toBe(0);
    expect(core.rollbackCount).toBe(0);
    expect(core.releaseCount).toBe(0);
    expect(core.destroyCount).toBe(0);
    expect(poolMock.state.queries).toHaveLength(0);
  });

  it('acquireCapacityLock mempertahankan nama lock dan timeout 5 detik', async () => {
    const transport = new FakeTransport();
    const { connection } = buatKoneksi(transport);

    await expect(acquireCapacityLock(connection)).resolves.toBe(true);

    expect(transport.queries).toHaveLength(1);
    expect(transport.queries[0]?.sql).toContain('GET_LOCK');
    expect(transport.queries[0]?.params).toEqual([
      BOOKING_CAPACITY_LOCK_NAME,
      BOOKING_CAPACITY_LOCK_TIMEOUT_SECONDS,
    ]);
    expect(BOOKING_CAPACITY_LOCK_TIMEOUT_SECONDS).toBe(5);
  });

  it('releaseCapacityConnection melepas lock lalu release koneksi tepat sekali', async () => {
    const transport = new FakeTransport();
    const { core, connection } = buatKoneksi(transport);

    await releaseCapacityConnection(connection, true);

    expect(transport.queries).toHaveLength(1);
    expect(transport.queries[0]?.sql).toContain('RELEASE_LOCK');
    expect(core.releaseCount).toBe(1);
    expect(core.destroyCount).toBe(0);
  });

  it('releaseCapacityConnection memusnahkan koneksi bila unlock melempar error', async () => {
    const transport = new FakeTransport();
    transport.releaseError = new Error('connection lost');
    const { core, connection } = buatKoneksi(transport);

    await releaseCapacityConnection(connection, true);

    expect(core.destroyCount).toBe(1);
    expect(core.releaseCount).toBe(0);
  });

  it('releaseCapacityConnection memusnahkan koneksi bila unlock mengembalikan false', async () => {
    const transport = new FakeTransport();
    transport.releaseResult = [[0]];
    const { core, connection } = buatKoneksi(transport);

    await releaseCapacityConnection(connection, true);

    expect(core.destroyCount).toBe(1);
    expect(core.releaseCount).toBe(0);
  });

  it('locked false hanya melepas koneksi tanpa query lock', async () => {
    const transport = new FakeTransport();
    const { core, connection } = buatKoneksi(transport);

    await releaseCapacityConnection(connection, false);

    expect(transport.queries).toHaveLength(0);
    expect(core.releaseCount).toBe(1);
    expect(core.destroyCount).toBe(0);
  });

  it('expireExpiredAwaitingBookings memakai koneksi caller dan select expired', async () => {
    const transport = new FakeTransport();
    transport.expiredRows = [[101, 5]];
    const { core, connection } = buatKoneksi(transport);

    await expect(expireExpiredAwaitingBookings(connection)).resolves.toBe(1);

    expect(transport.queries[0]?.sql).toContain('hold_until');
    expect(transport.queries.slice(1).every((q) => q.sql.startsWith('update '))).toBe(true);
    expect(core.beginCount).toBe(0);
    expect(core.commitCount).toBe(0);
    expect(core.rollbackCount).toBe(0);
    expect(core.releaseCount).toBe(0);
  });

  it('slotUsage dan listAvailability memakai pool default bila koneksi tidak diberikan', async () => {
    poolMock.state.queries.length = 0;
    poolMock.state.rows = [['08:00', 2]];

    await expect(slotUsage('2032-01-01')).resolves.toMatchObject({ '08:00': 2 });
    expect(poolMock.state.queries).toHaveLength(1);
    expect(poolMock.state.queries[0]?.sql).toContain('TIME_FORMAT');

    poolMock.state.queries.length = 0;
    poolMock.state.rows = [[2]];
    await listAvailability('2032-01-01');
    expect(poolMock.state.queries.length).toBeGreaterThan(0);
    expect(poolMock.state.queries.every((q) => !q.sql.includes('GET_LOCK'))).toBe(true);
  });

  it('mempertahankan exports, arity, dan isLockConflict cause-aware', () => {
    expect(BOOKING_SLOTS).toHaveLength(9);
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(isLockConflict({ cause: { errno: 1213 } })).toBe(true);
    expect(isLockConflict({ errno: 1214 })).toBe(false);

    expect(acquireCapacityLock.length).toBe(1);
    expect(slotUsage.length).toBe(1);
    // Function.length hanya berhenti di parameter default/rest; parameter
    // opsional `?` tetap dihitung. Koneksi caller diuji terpisah.
    expect(expireExpiredAwaitingBookings.length).toBe(0);
    expect(capacityBoard.length).toBe(3);
    expect(listAvailability.length).toBe(3);
    expect(releaseCapacityConnection.length).toBe(2);
    expect(isLockConflict.length).toBe(1);
  });
});
