import type { Pool } from 'mysql2/promise';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

type QueryInput = { sql: string; values?: unknown[]; rowsAsArray?: boolean };

// Transport mysql2 sintetis. Jalur Drizzle memakai query() dengan rowsAsArray
// dan [rows, fields]; raw caller yang belum migrasi tetap memakai execute().
const state = vi.hoisted(() => ({
  calls: [] as { sql: string; params: unknown[] }[],
  rows: [] as unknown[][],
}));

const transport = vi.hoisted(() => ({
  query(input: string | QueryInput, params: unknown[] = []) {
    const sql = typeof input === 'string' ? input : String(input?.sql ?? '');
    const values = params.length
      ? params
      : typeof input === 'string'
        ? []
        : (input.values ?? []);
    state.calls.push({ sql, params: values });
    const rows = sql.includes('checkout_url') ? state.rows : [];
    return [rows, []];
  },
  execute(sql: string, params: unknown[] = []) {
    state.calls.push({ sql, params });
    return [sql.includes('checkout_url') ? state.rows : [], []];
  },
}));

const chat = vi.hoisted(() => ({ databaseEnabled: false, groq: vi.fn() }));
vi.mock('../src/lib/db.js', () => ({ pool: transport }));
vi.mock('../src/config/database.js', async () => {
  const { drizzle } = await import('drizzle-orm/mysql2');
  // Transport sintetis mengikuti kontrak pool yang dipakai Drizzle.
  const database = drizzle(transport as unknown as Pool);
  return { database, db: database, closeDatabase: async () => {} };
});
vi.mock('../src/modules/auth/user.model.js', async (original) => ({
  ...(await original<typeof import('../src/modules/auth/user.model.js')>()),
  isTokenRevoked: vi.fn().mockResolvedValue(false),
}));
vi.mock('../src/config/env.js', async (original) => {
  const actual = await original<typeof import('../src/config/env.js')>();
  return {
    getEnv: () => ({
      ...actual.getEnv(),
      CHATBOT_DATABASE_ENABLED: chat.databaseEnabled,
    }),
  };
});
vi.mock('../src/modules/chatbot/groq-chat.js', async (original) => ({
  ...(await original<typeof import('../src/modules/chatbot/groq-chat.js')>()),
  askGroq: chat.groq,
}));

import { createApp } from '../src/app.js';
import { createAccessToken } from '../src/lib/jwt.js';
import { replyToChat } from '../src/modules/chatbot/chatbot.js';

const app = createApp();
const token = createAccessToken({
  id: 10,
  email: 'customer@example.test',
  role: 'customer',
} as never);

// Urutan kolom mengikuti proyeksi customerSelection() repository, lalu promoCode
// (detail) atau startedAt/latitude/longitude (list). DATE/DATETIME berupa string
// SQL UTC, bukan Date object.
function detailRow(overrides: Record<string, unknown> = {}) {
  return Object.values({
    id: 77,
    code: 'CG-TEST',
    date: '2030-01-02',
    time: '10:30',
    service: 'Basic',
    serviceImage: null,
    serviceDurationMinutes: 90,
    servicePrice: 13000,
    platformFee: 5000,
    discountAmount: 0,
    totalAmount: 13000,
    paymentStatus: 'paid',
    paymentMethod: 'qris',
    checkoutUrl: 'https://app.sandbox.midtrans.com/snap/token',
    status: 'confirmed',
    holdUntil: '2030-01-02 11:00:00',
    assignmentId: null,
    holdValid: 1,
    notes: '',
    hasReview: 0,
    reviewRating: null,
    reviewComment: null,
    reviewEditable: 0,
    reviewPhotoIds: null,
    reviewPhotos: null,
    addressLabel: 'Rumah',
    landmark: null,
    recipientName: 'Customer',
    recipientPhone: null,
    cleanerName: null,
    cleanerPhotoUrl: null,
    cleanerPhone: null,
    cleanerCompletedBookings: null,
    address: 'Jalan QA',
    refundDeadlineAt: null,
    promoCode: null,
    ...overrides,
  });
}

function listRow(overrides: Record<string, unknown> = {}) {
  return [...detailRow(overrides).slice(0, -1), null, null, null, null];
}

const bookingCalls = () =>
  state.calls.filter(({ sql }) => sql.includes('checkout_url'));

beforeEach(() => {
  vi.clearAllMocks();
  state.calls.length = 0;
  state.rows = [];
  chat.databaseEnabled = false;
  chat.groq.mockResolvedValue({ answer: 'Refund otomatis disetujui.' });
});

describe('customer booking payment method query and API regression', () => {
  it('exposes the refund deadline in owned cancelled booking detail and list', async () => {
    const status = 'cancelled';
    const refundDeadlineAt = '2030-01-04T10:30:00.000Z';
    const epoch = Date.parse(refundDeadlineAt);
    state.rows = [detailRow({ status, refundDeadlineAt: epoch })];
    const detail = await request(app).get('/api/customer/bookings/77')
      .set('Authorization', `Bearer ${token}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.refundDeadlineAt).toBe(refundDeadlineAt);
    expect(bookingCalls()[0]!.sql).toMatch(/UNIX_TIMESTAMP\(MAX\(`booking_status_history`\.`created_at`\)\)/i);
    state.rows = [listRow({ status, refundDeadlineAt: epoch })];
    const list = await request(app).get('/api/customer/bookings')
      .set('Authorization', `Bearer ${token}`);
    expect(list.status).toBe(200);
    expect(list.body.data[0].refundDeadlineAt).toBe(refundDeadlineAt);
  });
  it('reads only the current active Midtrans checkout for an owned pending booking', async () => {
    state.rows = [detailRow({ paymentStatus: null, paymentMethod: null })];
    const response = await request(app)
      .get('/api/customer/bookings/77')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
    expect(response.body.data.checkoutUrl).toBe(
      'https://app.sandbox.midtrans.com/snap/token',
    );
    const calls = bookingCalls();
    expect(calls).toHaveLength(1);
    const { sql, params } = calls[0]!;
    expect(sql).toMatch(/select `checkout_url` from `payment_sessions`/i);
    expect(sql).toMatch(
      /`payment_sessions`\.`reference_id` = `payments`\.`gateway_reference`/,
    );
    expect(sql).toMatch(/`payment_sessions`\.`reference_id` like \?/i);
    expect(sql).toMatch(/`payment_sessions`\.`status` = \?/);
    expect(sql).toMatch(/`payments`\.`status` = \?/);
    expect(sql).toMatch(/`payments`\.`method` <> \?/);
    expect(sql).toMatch(
      /`payment_sessions`\.`amount` = `bookings`\.`total_amount`/,
    );
    expect(params).toContain('mid-%');
    expect(params).toContain('active');
    expect(params).toContain('pending');
    expect(params).toContain('cash');
    expect(params).toContain(77);
    expect(params).toContain(10);
    for (const { sql: text } of state.calls)
      expect(text).not.toMatch(/\b(?:INSERT|UPDATE|DELETE)\b/i);
    expect(state.calls).toHaveLength(1);
  });
  it('returns checkoutUrl from the owned booking list query', async () => {
    state.rows = [
      listRow({
        status: 'awaiting_payment',
        paymentStatus: 'pending',
        paymentMethod: 'qris',
        checkoutUrl: 'https://app.sandbox.midtrans.com/snap/token',
      }),
    ];
    const response = await request(app)
      .get('/api/customer/bookings')
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
    expect(response.body.data[0].checkoutUrl).toBe(
      'https://app.sandbox.midtrans.com/snap/token',
    );
    const calls = bookingCalls();
    expect(calls).toHaveLength(1);
    const { sql, params } = calls[0]!;
    expect(sql).toMatch(/select `checkout_url` from `payment_sessions`/i);
    expect(sql).toMatch(
      /`payment_sessions`\.`reference_id` = `payments`\.`gateway_reference`/,
    );
    expect(sql).toMatch(/`payment_sessions`\.`reference_id` like \?/i);
    expect(params).toContain('mid-%');
    expect(params).toContain(10);
    expect(state.calls[0]!.sql).toContain('<= NOW()');
  });
  for (const path of ['/api/customer/bookings', '/api/customer/bookings/77']) {
    it.each(['cash', 'qris', 'dana', 'gopay', null])(
      `${path} returns paymentMethod %s from the owned booking query`,
      async (paymentMethod) => {
        const fields = {
          status: 'cancelled',
          paymentStatus: paymentMethod === null ? null : 'paid',
          paymentMethod,
        };
        state.rows = [
          path === '/api/customer/bookings'
            ? listRow(fields)
            : detailRow(fields),
        ];
        const response = await request(app)
          .get(path)
          .set('Authorization', `Bearer ${token}`);
        expect(response.status).toBe(200);
        const booking = Array.isArray(response.body.data)
          ? response.body.data[0]
          : response.body.data;
        expect(booking.paymentMethod).toBe(paymentMethod);
        expect(booking.paymentStatus).toBe(
          paymentMethod === null ? null : 'paid',
        );
        const isList = path === '/api/customer/bookings';
        const calls = bookingCalls();
        expect(calls).toHaveLength(1);
        const { sql, params } = calls[0]!;
        expect(sql).toMatch(/`payments`\.`method`/);
        expect(sql).toMatch(
          /left join `payments` on `payments`\.`booking_id` = `bookings`\.`id`/i,
        );
        expect(sql).toMatch(/`bookings`\.`customer_id` = \?/);
        expect(params).toContain(10);
        if (!isList) expect(params).toContain(77);
        for (const { sql: text } of state.calls)
          expect(text).not.toMatch(/\b(?:INSERT|UPDATE|DELETE)\b/i);
        if (isList) {
          expect(state.calls[0]!.sql).toContain('<= NOW()');
          expect(state.calls).toHaveLength(2);
        } else {
          expect(state.calls).toHaveLength(1);
        }
      },
    );
  }
});

describe.each([false, true])(
  'Boo manual refund guidance with database enabled=%s',
  (enabled) => {
    it.each([
      'Bagaimana cara refund?',
      'Pengembalian dana setelah pembatalan?',
      'refun otomatis?',
      'Refund pesanan saya CG-123?',
      'Saya komplain hasilnya kurang bersih dan ingin refund',
      'Tolong batalkan pesanan saya dan refund',
    ])(
      'keeps refund manual with the configured CS contact: %s',
      async (message) => {
        chat.databaseEnabled = enabled;
        const result = await replyToChat({ message, history: [] }, 10);
        expect(result.answer).toContain('082140636747');
        expect(result.answer).toContain('refund manual');
        expect(result.answer).toContain('tidak memicu refund otomatis');
        expect(result.answer).toContain('Boo tidak memproses refund');
        expect(result.answer).not.toContain('Refund otomatis disetujui');
        expect(chat.groq).not.toHaveBeenCalled();
        expect(result.attempts).toBe(0);
        expect(result.answer.length).toBeLessThanOrEqual(2500);
        for (const { sql } of state.calls)
          expect(sql).not.toMatch(/\b(?:INSERT|UPDATE|DELETE)\b/i);
        if (!enabled) expect(state.calls).toHaveLength(0);
      },
    );
  },
);
