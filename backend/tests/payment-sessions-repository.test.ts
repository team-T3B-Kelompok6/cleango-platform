import { beforeEach, describe, expect, it } from 'vitest';
import { drizzle } from 'drizzle-orm/mysql2';
import {
  createPaymentSessionsRepository,
  type PaymentSessionExecutor,
} from '../src/repositories/payment-sessions.repository.js';

type Call = { sql: string; params: unknown[]; rowsAsArray?: boolean | undefined };

const CREATED_AT = new Date('2026-11-20T02:00:00.000Z');
const UPDATED_AT = new Date('2026-11-20T02:30:00.000Z');
// mysql2 dengan timezone Z mengembalikan string UTC untuk TIMESTAMP/DATETIME.
const CREATED_AT_SQL = '2026-11-20 02:00:00.000';
const UPDATED_AT_SQL = '2026-11-20 02:30:00.000';
const CHECKOUT_URL = 'https://app.sandbox.midtrans.com/snap/test';

let calls: Call[];
let selectRows: unknown[][];
let updateAffectedRows: number;
let insertedId: number;

function handle(sql: string): unknown {
  if (/^insert into/.test(sql)) {
    return { insertId: insertedId, affectedRows: 1 };
  }
  if (/^update/.test(sql)) {
    return { affectedRows: updateAffectedRows };
  }
  if (/^select/.test(sql)) return selectRows;
  return {};
}

function makeDb() {
  const connection = {
    async query(options: { sql: string; rowsAsArray?: boolean }, params: unknown[]) {
      calls.push({ sql: options.sql, params, rowsAsArray: options.rowsAsArray });
      return [handle(options.sql), []];
    },
    async execute(sql: string, params: unknown[]) {
      calls.push({ sql, params });
      return [handle(sql), []];
    },
    release() {},
  };
  const client = {
    getConnection: async () => connection,
    query: (options: { sql: string; rowsAsArray?: boolean }, params: unknown[]) =>
      connection.query(options, params),
    execute: (sql: string, params: unknown[]) => connection.execute(sql, params),
    release: () => {},
  };
  return drizzle(client as never);
}

describe('payment sessions repository', () => {
  let db: ReturnType<typeof makeDb>;

  beforeEach(() => {
    calls = [];
    selectRows = [
      [31, 9, 'mid-test', 'mid-test', 'qris', '1200.00', CHECKOUT_URL, null, 'active', CREATED_AT_SQL, UPDATED_AT_SQL],
    ];
    updateAffectedRows = 1;
    insertedId = 31;
    db = makeDb();
  });

  it('memetakan baris sesi dengan amount decimal dan expires_at null', async () => {
    const repo = createPaymentSessionsRepository(db);

    await expect(repo.listByBooking(9)).resolves.toEqual([
      {
        id: 31,
        bookingId: 9,
        referenceId: 'mid-test',
        sessionId: 'mid-test',
        method: 'qris',
        amount: 1200,
        checkoutUrl: CHECKOUT_URL,
        expiresAt: null,
        status: 'active',
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
      },
    ]);
    expect(calls[0]?.rowsAsArray).toBe(true);
    expect(calls[0]?.sql).toContain('from `payment_sessions`');
    expect(calls[0]?.sql).toContain('order by');
    expect(calls[0]?.params).toEqual([9]);
  });

  it('mengunci baris saat diminta for update', async () => {
    const repo = createPaymentSessionsRepository(db);

    await repo.listByBooking(9, { forUpdate: true });

    expect(calls[0]?.sql).toContain('for update');
  });

  it('menemukan sesi berdasarkan reference_id', async () => {
    const repo = createPaymentSessionsRepository(db);

    await expect(repo.findByReference('mid-test')).resolves.toMatchObject({ id: 31 });
    expect(calls[0]?.sql).toContain('`reference_id`');
    expect(calls[0]?.params).toEqual(['mid-test', 1]);

    selectRows = [];
    await expect(repo.findByReference('mid-none')).resolves.toBeNull();
  });

  it('menemukan sesi berdasarkan id dengan kunci for update', async () => {
    const repo = createPaymentSessionsRepository(db);

    await expect(repo.findById(31, { forUpdate: true })).resolves.toMatchObject({ id: 31 });
    expect(calls[0]?.sql).toContain('for update');
    expect(calls[0]?.params).toEqual([31, 1]);
  });

  it('menyisipkan reservasi creating dan mengembalikan insert id', async () => {
    const repo = createPaymentSessionsRepository(db);

    await expect(
      repo.insert({ bookingId: 9, referenceId: 'mid-new', method: 'dana', amount: 1200 }),
    ).resolves.toBe(31);
    expect(calls[0]?.sql).toMatch(/^insert into `payment_sessions`/);
    expect(calls[0]?.params).toEqual([9, 'mid-new', 'dana', '1200', 'creating']);
  });

  it('hanya mengubah status sesuai predikat dan melaporkan affected rows', async () => {
    const repo = createPaymentSessionsRepository(db);

    await expect(
      repo.update(31, { status: 'unknown' }, { onlyStatus: 'creating' }),
    ).resolves.toBe(true);
    expect(calls[0]?.sql).toContain('set `status` = ?');
    expect(calls[0]?.sql).toContain('`status` = ?');
    expect(calls[0]?.params).toEqual(['unknown', 31, 'creating']);

    updateAffectedRows = 0;
    await expect(
      repo.update(31, { status: 'unknown' }, { onlyStatus: 'creating' }),
    ).resolves.toBe(false);
  });

  it('menandai unknown hanya untuk status creating', async () => {
    const repo = createPaymentSessionsRepository(db);

    await expect(repo.markUnknownIfCreating(31)).resolves.toBe(true);
    expect(calls[0]?.params).toEqual(['unknown', 31, 'creating']);
  });

  it('menjaga expires_at null dan Date UTC pada pembaruan', async () => {
    const repo = createPaymentSessionsRepository(db);
    const expiresAt = new Date('2026-11-21T10:00:00.000Z');

    await repo.update(31, {
      sessionId: 'mid-x',
      checkoutUrl: 'https://checkout.example/x',
      expiresAt,
    });
    expect(calls[0]?.params).toEqual(['mid-x', 'https://checkout.example/x', '2026-11-21 10:00:00.000', 31]);

    await repo.update(31, { expiresAt: null });
    expect(calls[1]?.params).toEqual([null, 31]);
  });

  it('memetakan amount decimal tanpa kehilangan nilai', async () => {
    selectRows = [
      [32, 9, 'mid-dec', null, 'gopay', '1200.10', null, null, 'creating', CREATED_AT_SQL, UPDATED_AT_SQL],
    ];
    const repo = createPaymentSessionsRepository(db);

    await expect(repo.findByReference('mid-dec')).resolves.toMatchObject({ amount: 1200.1 });
  });

  it('menerima executor transaksi yang disuntikkan', async () => {
    const result = await db.transaction(async (tx) => {
      const repo = createPaymentSessionsRepository(tx as unknown as PaymentSessionExecutor);
      const sessions = await repo.listByBooking(9);
      await repo.insert({ bookingId: 9, referenceId: 'mid-tx', method: 'qris', amount: 1200 });
      return sessions.length;
    });

    expect(result).toBe(1);
    expect(calls.map((call) => call.sql)).toEqual(
      expect.arrayContaining([expect.stringContaining('begin'), expect.stringContaining('commit')]),
    );
    expect(calls.some((call) => call.sql.startsWith('insert into `payment_sessions`'))).toBe(true);
  });

  it('menolak pembaruan kosong tanpa mengirim query', async () => {
    const repo = createPaymentSessionsRepository(db);

    await expect(repo.update(31, {})).resolves.toBe(false);
    expect(calls).toEqual([]);
  });
});
