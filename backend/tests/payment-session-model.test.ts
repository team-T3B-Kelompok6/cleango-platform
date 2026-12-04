import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/db.js', () => ({ pool: { getConnection: vi.fn(), execute: vi.fn() } }));
vi.mock('../src/config/database.js', async () => {
  const { drizzle } = await import('drizzle-orm/mysql2');
  const { pool } = await import('../src/lib/db.js');
  return { db: drizzle(pool), database: drizzle(pool) };
});
vi.mock('../src/modules/payment/midtrans.js', () => ({ createSession: vi.fn(), readSession: vi.fn() }));
vi.mock('../src/config/env.js', () => ({ getEnv: vi.fn() }));
vi.mock('../src/lib/firebase-push.js', () => ({ notifyCustomerNotification: vi.fn().mockResolvedValue(undefined) }));

import { pool } from '../src/lib/db.js';
import { notifyCustomerNotification } from '../src/lib/firebase-push.js';
import { AppError } from '../src/lib/AppError.js';
import { getEnv } from '../src/config/env.js';
import { createSession as createMidtransSession, readSession as readMidtransSession } from '../src/modules/payment/midtrans.js';
import { applyPaymentEvent, applyMidtransSessionEvent, startBookingPayment } from '../src/modules/payment/payment.model.js';

type Row = Record<string, unknown>;
let booking: Row | undefined;
let session: Row | undefined;
let payment: Row | undefined;
let inTransaction: boolean;
let notifications: number;
let redemptions: number;
let statements: string[];
const event = { sessionId: 'mid-test', referenceId: 'mid-test', status: 'paid' as const, amount: 1200 };

function seed(status = 'active', paymentStatus = 'pending') {
  session = { id: 31, booking_id: 9, reference_id: 'mid-test', session_id: 'mid-test', method: 'qris',
    amount: '1200.00', checkout_url: 'https://app.sandbox.midtrans.com/snap/test', expires_at: null, status };
  payment = { id: 7, method: 'qris', gateway_reference: 'mid-test', amount: '1200.00', status: paymentStatus };
}

function midtransRemote(status: 'ACTIVE' | 'COMPLETED' | 'EXPIRED' | 'CANCELED' = 'ACTIVE') {
  return { sessionId: String(session?.reference_id ?? 'mid-test'), referenceId: String(session?.reference_id ?? 'mid-test'), status,
    amount: 1200, currency: 'IDR' as const, sessionType: 'PAY' as const, checkoutUrl: null, expiresAt: null };
}

function remote(status: 'ACTIVE' | 'COMPLETED' | 'EXPIRED' | 'CANCELED' = 'COMPLETED') {
  return { ...midtransRemote(status), checkoutUrl: 'https://app.sandbox.midtrans.com/snap/test' };
}

async function execute(sql: string, values: unknown[] = []) {
  statements.push(sql);
  if (sql.startsWith('SELECT') && sql.includes('FROM bookings')) return [[...(booking ? [booking] : [])], []];
  if (sql.startsWith('SELECT') && sql.includes('FROM payment_sessions')) return [[...(session ? [session] : [])], []];
  if (sql.startsWith('SELECT') && sql.includes('FROM payments')) return [[...(payment ? [payment] : [])], []];
  if (sql.startsWith('INSERT INTO payment_sessions')) {
    session = { id: 31, booking_id: values[0], reference_id: values[1], method: values[2], amount: values[3], status: 'creating', session_id: null };
    return [{ insertId: 31 }, []];
  }
  if (sql.startsWith('INSERT INTO payments')) {
    payment = sql.includes("VALUES (?, 'cash'")
      ? { id: 7, method: 'cash', amount: values[1], status: 'pending', gateway_reference: null }
      : { id: 7, method: values[1], amount: values[2], status: 'pending', gateway_reference: values[3] };
  }
  if (sql.startsWith('UPDATE payment_sessions')) {
    if (sql.includes("status = 'unknown'")) {
      if (session?.status === 'creating') session.status = 'unknown';
    } else if (sql.includes('checkout_url')) {
      Object.assign(session!, { session_id: values[0], checkout_url: values[1], expires_at: values[2], status: 'active' });
    } else Object.assign(session!, { session_id: values[0], status: values[1] });
  }
  if (sql.startsWith('UPDATE payments')) payment!.status = values[0];
  if (sql.startsWith("UPDATE bookings SET status = 'confirmed'") && booking?.status === 'awaiting_payment') booking.status = 'confirmed';
  if (sql.startsWith('UPDATE promo_usages')) redemptions++;
  return [{ affectedRows: 1 }, []];
}

async function query(options: { sql: string; rowsAsArray?: boolean }, values: unknown[] = []) {
  expect(inTransaction).toBe(true);
  if (/^select CASE/i.test(options.sql)) {
    expect(values).toEqual([9, 4, 1]);
    expect(options.rowsAsArray).toBe(true);
    expect(payment?.status).toBe('paid');
    return [[[Date.now() + 86400000]], []];
  }
  expect(options.sql).toMatch(/^insert into `notifications` /);
  expect(options.rowsAsArray).not.toBe(true);
  if (values[4] === 'Pesanan dikonfirmasi') {
    expect(values).toEqual([4, 9, null, 'order', 'Pesanan dikonfirmasi', 'Mohon tunggu pemilihan petugas.']);
  } else if (values[4] === 'Menunggu Pembayaran') {
    expect(values).toEqual([4, 9, null, 'order', 'Menunggu Pembayaran', 'Selesaikan pembayaran sebelum batas waktu agar pesanan dapat dikonfirmasi.']);
  } else if (values[4] === 'Pembayaran kedaluwarsa') {
    expect(values).toEqual([
      4, 9, null, 'payment', 'Pembayaran kedaluwarsa',
      'Batas pembayaran pesanan BK-9 telah berakhir.',
    ]);
  } else {
    expect(values).toEqual([
      4, 9, null, 'payment', 'Pembayaran diterima',
      booking?.status === 'cancelled'
        ? expect.stringContaining('Jika perlu refund')
        : 'Pembayaran untuk pesanan BK-9 sudah diterima.',
    ]);
  }
  statements.push(options.sql);
  notifications++;
  return [{ insertId: 88, affectedRows: 1 }, []];
}

beforeEach(() => {
  vi.resetAllMocks();
  booking = { id: 9, status: 'confirmed', total: '1200.00', customerId: 4, code: 'BK-9' };
  session = undefined;
  payment = undefined;
  inTransaction = false;
  notifications = 0;
  redemptions = 0;
  statements = [];
  vi.mocked(getEnv).mockReturnValue({ MIDTRANS_SERVER_KEY: 'secret' } as ReturnType<typeof getEnv>);
  vi.mocked(notifyCustomerNotification).mockImplementation(async () => { expect(inTransaction).toBe(false); });
  vi.mocked(pool.execute).mockImplementation(execute as never);
  vi.mocked(pool.getConnection).mockImplementation(async () => ({
    beginTransaction: vi.fn(async () => { expect(inTransaction).toBe(false); inTransaction = true; }),
    commit: vi.fn(async () => { inTransaction = false; }),
    rollback: vi.fn(async () => { inTransaction = false; }),
    release: vi.fn(),
    execute,
    query,
  }) as never);
  vi.mocked(createMidtransSession).mockImplementation(async (input) => {
    expect(inTransaction).toBe(false);
    expect(session?.status).toBe('creating');
    expect(payment?.gateway_reference).toBe(input.referenceId);
    expect(input.amount).toBe(1200);
    expect(input.referenceId).toMatch(/^mid-[0-9a-f-]{36}$/);
    expect(input.referenceId.length).toBeLessThanOrEqual(50);
    return { sessionId: input.referenceId, checkoutUrl: 'https://app.sandbox.midtrans.com/snap/test', expiresAt: null };
  });
  vi.mocked(readMidtransSession).mockImplementation(async () => {
    expect(inTransaction).toBe(false);
    return remote();
  });
});

describe('durable provider reservations', () => {
  it.each([false, true])('cash confirms awaiting booking including existing pending payment=%s', async (existing) => {
    booking!.status = 'awaiting_payment';
    if (existing) payment = { id: 7, method: 'cash', status: 'pending', amount: 1200 };
    expect(await startBookingPayment(4, 9, 'cash')).toEqual({ ok: true, status: 'pending' });
    expect(notifications).toBe(1);
    expect(notifyCustomerNotification).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      title: 'Pesanan dikonfirmasi', message: 'Mohon tunggu pemilihan petugas.',
    }));
    expect(await startBookingPayment(4, 9, 'cash')).toEqual({ ok: true, status: 'pending' });
    expect(notifications).toBe(1);
    expect(booking?.status).toBe('confirmed');
  });
  it.each(['awaiting_payment', 'cancelled', 'completed'])('paid settlement only confirms awaiting state, not %s terminal state', async (initial) => {
    seed();
    booking!.status = initial;
    expect(await applyMidtransSessionEvent(event)).toEqual({ ok: true, status: 'paid' });
    expect(booking?.status).toBe(initial === 'awaiting_payment' ? 'confirmed' : initial);
    expect(notifications).toBe(1);
    await applyMidtransSessionEvent(event);
    expect(notifications).toBe(1);
    expect(notifyCustomerNotification).toHaveBeenCalledOnce();
  });
  it('commits Midtrans reservation and pending payment before HTTP; binds order ID', async () => {
    vi.mocked(getEnv).mockReturnValue({ MIDTRANS_SERVER_KEY: 'secret' } as ReturnType<typeof getEnv>);
    expect(await startBookingPayment(4, 9, 'qris')).toEqual({ ok: true, status: 'pending',
      checkoutUrl: 'https://app.sandbox.midtrans.com/snap/test', expiresAt: null });
    expect(session?.status).toBe('active');
    expect(session?.session_id).toBe(session?.reference_id);
    expect(session?.expires_at).toBeNull();
    expect(payment?.status).toBe('pending');
    expect(createMidtransSession).toHaveBeenCalledOnce();
    expect(statements.findIndex((sql) => sql.includes('FROM bookings'))).toBeLessThan(statements.findIndex((sql) => sql.includes('FROM payment_sessions')));
  });

  it.each(['gopay', 'dana'] as const)('rejects new %s payments before DB or provider access', async (method) => {
    expect(await startBookingPayment(4, 9, method)).toEqual({ ok: false, reason: 'GATEWAY_UNAVAILABLE' });
    expect(pool.getConnection).not.toHaveBeenCalled();
    expect(createMidtransSession).not.toHaveBeenCalled();
  });

  it('missing Midtrans configuration makes no DB reservation', async () => {
    vi.mocked(getEnv).mockReturnValue({ MIDTRANS_SERVER_KEY: '' } as ReturnType<typeof getEnv>);
    expect(await startBookingPayment(4, 9, 'qris')).toEqual({ ok: false, reason: 'GATEWAY_UNAVAILABLE' });
    expect(session).toBeUndefined();
    expect(payment).toBeUndefined();
    expect(createMidtransSession).not.toHaveBeenCalled();
  });

  it.each(['creating', 'unknown'])('rejects retries and cash against %s reservations for both providers', async (status) => {
    for (const referenceId of ['cg-test', 'mid-test']) {
      seed(status);
      session!.reference_id = referenceId;
      payment!.gateway_reference = referenceId;
      await expect(startBookingPayment(4, 9, 'qris')).rejects.toMatchObject({ statusCode: 409 });
      await expect(startBookingPayment(4, 9, 'cash')).rejects.toMatchObject({ statusCode: 409 });
    }
    expect(createMidtransSession).not.toHaveBeenCalled();
  });

  it.each(['active', 'creating', 'unknown', 'completed'])('legacy %s blocks charge and cash without network or mutations', async (status) => {
    seed(status);
    Object.assign(session!, { reference_id: 'cg-test', session_id: 'ps-test' });
    payment!.gateway_reference = 'cg-test';
    const before = structuredClone({ session, payment });
    for (const method of ['qris', 'cash'] as const) {
      await expect(startBookingPayment(4, 9, method)).rejects.toMatchObject({
        statusCode: 409, code: 'PAYMENT_SESSION_CONFLICT', message: expect.stringContaining('hubungi admin'),
      });
    }
    expect({ session, payment }).toEqual(before);
    expect(statements.every((sql) => sql.startsWith('SELECT'))).toBe(true);
    expect(createMidtransSession).not.toHaveBeenCalled();
    expect(readMidtransSession).not.toHaveBeenCalled();
  });

  it('older unresolved legacy session blocks new charge and cash behind newer expired session', async () => {
    seed('expired', 'expired');
    const connection = await pool.getConnection();
    vi.mocked(pool.getConnection).mockResolvedValue({ ...connection,
      execute: async (sql: string, values: unknown[]) => sql.startsWith('SELECT * FROM payment_sessions')
        ? [[session, { ...session, id: 30, reference_id: 'cg-old', status: 'active' }], []]
        : execute(sql, values),
    } as never);
    for (const method of ['qris', 'cash'] as const) {
      await expect(startBookingPayment(4, 9, method)).rejects.toMatchObject({ code: 'PAYMENT_SESSION_CONFLICT' });
    }
    expect(statements.every((sql) => sql.startsWith('SELECT'))).toBe(true);
    expect(createMidtransSession).not.toHaveBeenCalled();
    expect(readMidtransSession).not.toHaveBeenCalled();
  });

  it('timeout marks unknown and never blindly creates again', async () => {
    vi.mocked(createMidtransSession).mockRejectedValueOnce(new Error('timeout'));
    await expect(startBookingPayment(4, 9, 'qris')).rejects.toThrow('timeout');
    expect(session?.status).toBe('unknown');
    await expect(startBookingPayment(4, 9, 'qris')).rejects.toMatchObject({ statusCode: 409 });
    expect(createMidtransSession).toHaveBeenCalledOnce();
  });

  it('reuses stored Snap URL when status endpoint says order not charged', async () => {
    session = { id: 31, booking_id: 9, reference_id: 'mid-test', session_id: 'mid-test', method: 'qris', amount: '1200.00',
      checkout_url: 'https://app.sandbox.midtrans.com/snap/test', expires_at: null, status: 'active' };
    payment = { id: 7, method: 'qris', gateway_reference: 'mid-test', amount: '1200.00', status: 'pending' };
    vi.mocked(readMidtransSession).mockRejectedValue(new AppError(502, 'not charged', 'MIDTRANS_NOT_CHARGED'));
    expect(await startBookingPayment(4, 9, 'qris')).toEqual({ ok: true, status: 'pending', checkoutUrl: session.checkout_url, expiresAt: null });
    expect(createMidtransSession).not.toHaveBeenCalled();
    vi.mocked(readMidtransSession).mockResolvedValue(midtransRemote());
    session.expires_at = new Date('2026-11-12T10:00:00Z');
    expect(await startBookingPayment(4, 9, 'qris')).toEqual({ ok: true, status: 'pending', checkoutUrl: session.checkout_url, expiresAt: '2026-11-12T10:00:00.000Z' });
    vi.mocked(readMidtransSession).mockRejectedValue(new AppError(502, 'refund', 'MIDTRANS_RECONCILIATION_REQUIRED'));
    await expect(startBookingPayment(4, 9, 'qris')).rejects.toMatchObject({ code: 'MIDTRANS_RECONCILIATION_REQUIRED' });
  });

  it('reuses verified active URL, blocks cash, creates no duplicate session', async () => {
    seed();
    vi.mocked(readMidtransSession).mockResolvedValue(remote('ACTIVE'));
    expect(await startBookingPayment(4, 9, 'qris')).toMatchObject({ ok: true, status: 'pending', checkoutUrl: 'https://app.sandbox.midtrans.com/snap/test' });
    await expect(startBookingPayment(4, 9, 'cash')).rejects.toMatchObject({ statusCode: 409 });
  });

  it('expiry reconciles payment; next explicit retry gets new reference', async () => {
    seed();
    vi.mocked(readMidtransSession).mockImplementation(async () => { expect(inTransaction).toBe(false); return remote('EXPIRED'); });
    expect(await startBookingPayment(4, 9, 'qris')).toMatchObject({ ok: true, status: 'expired', checkoutUrl: null });
    expect(payment?.status).toBe('expired');
    expect(notifications).toBe(1);
    expect(await startBookingPayment(4, 9, 'qris')).toMatchObject({ ok: true, status: 'pending' });
    expect(payment?.gateway_reference).toMatch(/^mid-/);
  });

  it('does not overwrite completion delivered before creation response', async () => {
    vi.mocked(createMidtransSession).mockImplementationOnce(async () => {
      expect(inTransaction).toBe(false);
      vi.mocked(readMidtransSession).mockResolvedValue(midtransRemote('COMPLETED'));
      expect(await applyMidtransSessionEvent({ ...event, sessionId: String(session!.reference_id), referenceId: String(session!.reference_id) })).toEqual({ ok: true, status: 'paid' });
      return { sessionId: String(session!.reference_id), checkoutUrl: 'https://app.sandbox.midtrans.com/snap/test', expiresAt: null };
    });
    expect(await startBookingPayment(4, 9, 'qris')).toEqual({ ok: true, status: 'paid' });
    expect(session?.status).toBe('completed');
    expect(notifications).toBe(1);
  });

  it('timeout after webhook completion cannot downgrade completed reservation', async () => {
    vi.mocked(createMidtransSession).mockImplementationOnce(async () => {
      vi.mocked(readMidtransSession).mockResolvedValue(midtransRemote('COMPLETED'));
      await applyMidtransSessionEvent({ ...event, sessionId: String(session!.reference_id), referenceId: String(session!.reference_id) });
      throw new Error('response lost');
    });
    await expect(startBookingPayment(4, 9, 'qris')).rejects.toThrow('response lost');
    expect(session?.status).toBe('completed');
    expect(payment?.status).toBe('paid');
    expect(await startBookingPayment(4, 9, 'qris')).toEqual({ ok: true, status: 'paid' });
    expect(notifications).toBe(1);
  });

  it('binding DB failure rolls back and conservatively marks reservation unknown', async () => {
    const rollback = vi.fn(async () => { inTransaction = false; });
    const release = vi.fn();
    vi.mocked(createMidtransSession).mockImplementationOnce(async () => {
      vi.mocked(pool.getConnection).mockResolvedValueOnce({
        beginTransaction: async () => { inTransaction = true; },
        commit: async () => { inTransaction = false; },
        rollback,
        release,
        execute: async (sql: string, values: unknown[]) => {
          if (sql.startsWith('UPDATE payment_sessions')) throw new Error('DB unavailable');
          return execute(sql, values);
        },
      } as never);
      return { sessionId: String(session!.reference_id), checkoutUrl: 'https://app.sandbox.midtrans.com/snap/test', expiresAt: null };
    });
    await expect(startBookingPayment(4, 9, 'qris')).rejects.toThrow('DB unavailable');
    expect(rollback).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
    expect(session?.status).toBe('unknown');
  });

  it('rejects fractional IDR and unauthorized bookings before HTTP', async () => {
    booking!.total = '1200.10';
    await expect(startBookingPayment(4, 9, 'qris')).rejects.toMatchObject({ code: 'INVALID_PAYMENT_AMOUNT' });
    booking = undefined;
    expect(await startBookingPayment(4, 9, 'qris')).toEqual({ ok: false, reason: 'NOT_FOUND' });
  });
});

describe('verified session settlement', () => {
  it('rolls back without push when settlement commit fails', async () => {
    seed();
    const connection = await pool.getConnection();
    const rollback = vi.fn(async () => { inTransaction = false; });
    const release = vi.fn();
    vi.mocked(pool.getConnection).mockResolvedValueOnce({ ...connection,
      commit: vi.fn(async () => { throw new Error('commit failed'); }),
      rollback,
      release,
    } as never);
    await expect(applyMidtransSessionEvent(event)).rejects.toThrow('commit failed');
    expect(notifications).toBe(1);
    expect(rollback).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
    expect(notifyCustomerNotification).not.toHaveBeenCalled();
  });

  it('settles Midtrans completion idempotently and rejects cross-provider events', async () => {
    session = { id: 31, booking_id: 9, reference_id: 'mid-test', session_id: 'mid-test', method: 'qris', amount: '1200.00',
      checkout_url: 'https://app.sandbox.midtrans.com/snap/test', expires_at: null, status: 'active' };
    payment = { id: 7, method: 'qris', gateway_reference: 'mid-test', amount: '1200.00', status: 'pending' };
    vi.mocked(readMidtransSession).mockResolvedValue(midtransRemote('COMPLETED'));
    const midEvent = { sessionId: 'mid-test', referenceId: 'mid-test', status: 'paid' as const, amount: 1200 };
    expect(await applyMidtransSessionEvent({ ...midEvent, referenceId: 'cg-test' })).toEqual({ ok: false, reason: 'NOT_FOUND' });
    expect(await applyMidtransSessionEvent(midEvent)).toEqual({ ok: true, status: 'paid' });
    expect(await applyMidtransSessionEvent(midEvent)).toEqual({ ok: true, status: 'paid' });
    expect(payment?.status).toBe('paid');
    expect(notifications).toBe(1);
    expect(notifyCustomerNotification).toHaveBeenCalledOnce();
    expect(notifyCustomerNotification).toHaveBeenCalledWith(expect.objectContaining({ notificationId: '88', bookingId: 9, type: 'payment' }));
  });

  it('rejects Midtrans callback amount mismatch and preserves paid on expiry', async () => {
    session = { id: 31, booking_id: 9, reference_id: 'mid-test', session_id: 'mid-test', method: 'qris', amount: '1200.00', checkout_url: null, expires_at: null, status: 'completed' };
    payment = { id: 7, method: 'qris', gateway_reference: 'mid-test', amount: '1200.00', status: 'paid' };
    vi.mocked(readMidtransSession).mockResolvedValue(midtransRemote('COMPLETED'));
    expect(await applyMidtransSessionEvent({ sessionId: 'mid-test', referenceId: 'mid-test', status: 'paid', amount: 1201 })).toEqual({ ok: false, reason: 'AMOUNT_MISMATCH' });
    vi.mocked(readMidtransSession).mockResolvedValue(midtransRemote('EXPIRED'));
    expect(await applyMidtransSessionEvent({ sessionId: 'mid-test', referenceId: 'mid-test', status: 'expired', amount: 1200 })).toEqual({ ok: true, status: 'paid' });
    expect(payment?.status).toBe('paid');
  });

  it('accepts late completion after expiry, redeems and notifies once', async () => {
    seed('expired', 'expired');
    expect(await applyMidtransSessionEvent(event)).toEqual({ ok: true, status: 'paid' });
    expect(await applyMidtransSessionEvent(event)).toEqual({ ok: true, status: 'paid' });
    expect(session?.status).toBe('completed');
    expect(payment?.status).toBe('paid');
    expect(notifications).toBe(1);
    expect(redemptions).toBe(1);
  });

  it('ignores expiry after paid without downgrading session', async () => {
    seed('completed', 'paid');
    vi.mocked(readMidtransSession).mockResolvedValue(remote('EXPIRED'));
    expect(await applyMidtransSessionEvent({ ...event, status: 'expired' })).toEqual({ ok: true, status: 'paid' });
    expect(session?.status).toBe('completed');
    expect(payment?.status).toBe('paid');
    expect(notifications).toBe(0);
  });

  it.each([
    { amount: 1200.1 }, { amount: 1201 }, { referenceId: 'cg-other' },
    { sessionId: 'ps-other' }, { currency: 'USD' }, { sessionType: 'SAVE' },
  ])('rejects remote mismatch %j', async (change) => {
    seed();
    vi.mocked(readMidtransSession).mockResolvedValue({ ...remote(), ...change } as ReturnType<typeof remote>);
    expect(await applyMidtransSessionEvent(event)).toEqual({ ok: false, reason: 'AMOUNT_MISMATCH' });
    expect(payment?.status).toBe('pending');
    expect(notifications).toBe(0);
  });

  it('rejects wrong callback amount and session ID', async () => {
    seed();
    expect(await applyMidtransSessionEvent({ ...event, amount: 1200.01 })).toEqual({ ok: false, reason: 'AMOUNT_MISMATCH' });
    expect(await applyMidtransSessionEvent({ ...event, sessionId: 'ps-other' })).toEqual({ ok: false, reason: 'NOT_FOUND' });
    expect(notifications).toBe(0);
  });

  it.each([
    { method: 'cash', gateway_reference: null },
    { method: 'qris', gateway_reference: 'mid-newer' },
  ])('does not silently overwrite conflicting payment %j', async (change) => {
    seed();
    Object.assign(payment!, change);
    await expect(applyMidtransSessionEvent(event)).rejects.toMatchObject({ statusCode: 409 });
    expect(session?.status).toBe('active');
    expect(payment?.status).toBe('pending');
    expect(notifications).toBe(0);
  });

  it.each(['active', 'creating', 'unknown', 'completed'])('generic cash settlement cannot bypass unresolved legacy %s session', async (status) => {
    seed(status);
    session!.reference_id = 'cg-test';
    Object.assign(payment!, { method: 'cash', gateway_reference: null });
    await expect(applyPaymentEvent({ bookingId: 9, status: 'paid', amount: 1200, reference: null })).rejects.toMatchObject({ code: 'PAYMENT_SESSION_CONFLICT' });
    expect(payment?.status).toBe('pending');
    expect(session?.status).toBe(status);
    expect(statements.every((sql) => sql.startsWith('SELECT'))).toBe(true);
  });

  it('generic legacy event cannot settle digital payment', async () => {
    seed();
    await expect(applyPaymentEvent({ bookingId: 9, status: 'paid', amount: 1200, reference: 'mid-test' })).rejects.toMatchObject({ statusCode: 409 });
    expect(payment?.status).toBe('pending');
  });

  it('active polling checks failed reconciliation before reporting paid', async () => {
    seed();
    vi.mocked(readMidtransSession).mockResolvedValueOnce(remote()).mockResolvedValueOnce({ ...remote(), amount: 1201 });
    await expect(startBookingPayment(4, 9, 'qris')).rejects.toMatchObject({ statusCode: 409 });
    expect(payment?.status).toBe('pending');
  });
});
