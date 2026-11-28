import { and, desc, eq } from 'drizzle-orm';
import type { database } from '../config/database.js';
import { paymentSessions } from '../models/payment-sessions.js';
import type {
  PaymentSession,
  PaymentSessionInsert,
  PaymentSessionMethod,
  PaymentSessionStatus,
  PaymentSessionUpdate,
} from '../types/payment-session.js';

// Hanya operasi query Drizzle; database dan TX punya bentuk yang sama.
type PaymentSessionDb = typeof database;
export type PaymentSessionExecutor = Pick<
  PaymentSessionDb,
  'select' | 'insert' | 'update' | 'delete'
>;

const PAYMENT_SESSION_COLUMNS = {
  id: paymentSessions.id,
  bookingId: paymentSessions.bookingId,
  referenceId: paymentSessions.referenceId,
  sessionId: paymentSessions.sessionId,
  method: paymentSessions.method,
  amount: paymentSessions.amount,
  checkoutUrl: paymentSessions.checkoutUrl,
  expiresAt: paymentSessions.expiresAt,
  status: paymentSessions.status,
  createdAt: paymentSessions.createdAt,
  updatedAt: paymentSessions.updatedAt,
} as const;

type PaymentSessionRow = {
  id: number;
  bookingId: number;
  referenceId: string;
  sessionId: string | null;
  method: PaymentSessionMethod;
  amount: string;
  checkoutUrl: string | null;
  expiresAt: Date | null;
  status: PaymentSessionStatus;
  createdAt: Date;
  updatedAt: Date;
};

function mapPaymentSession(row: PaymentSessionRow): PaymentSession {
  return { ...row, amount: Number(row.amount) };
}

export function createPaymentSessionsRepository(executor: PaymentSessionExecutor) {
  async function updateFields(
    id: number,
    fields: PaymentSessionUpdate,
    options?: { onlyStatus?: PaymentSessionStatus },
  ): Promise<boolean> {
    const values: {
      sessionId?: string | null;
      checkoutUrl?: string | null;
      expiresAt?: Date | null;
      status?: PaymentSessionStatus;
    } = {};
    if (fields.sessionId !== undefined) values.sessionId = fields.sessionId;
    if (fields.checkoutUrl !== undefined) values.checkoutUrl = fields.checkoutUrl;
    if (fields.expiresAt !== undefined) values.expiresAt = fields.expiresAt;
    if (fields.status !== undefined) values.status = fields.status;
    if (Object.keys(values).length === 0) return false;

    const where = options?.onlyStatus
      ? and(eq(paymentSessions.id, id), eq(paymentSessions.status, options.onlyStatus))
      : eq(paymentSessions.id, id);
    const [result] = await executor
      .update(paymentSessions)
      .set(values)
      .where(where);
    return (result?.affectedRows ?? 0) > 0;
  }

  return {
    async listByBooking(
      bookingId: number,
      options?: { forUpdate?: boolean },
    ): Promise<PaymentSession[]> {
      const query = executor
        .select(PAYMENT_SESSION_COLUMNS)
        .from(paymentSessions)
        .where(eq(paymentSessions.bookingId, bookingId))
        .orderBy(desc(paymentSessions.id));
      const rows = options?.forUpdate ? await query.for('update') : await query;
      return rows.map(mapPaymentSession);
    },

    async findByReference(referenceId: string): Promise<PaymentSession | null> {
      const rows = await executor
        .select(PAYMENT_SESSION_COLUMNS)
        .from(paymentSessions)
        .where(eq(paymentSessions.referenceId, referenceId))
        .limit(1);
      return rows[0] ? mapPaymentSession(rows[0]) : null;
    },

    async findById(
      id: number,
      options?: { forUpdate?: boolean },
    ): Promise<PaymentSession | null> {
      const query = executor
        .select(PAYMENT_SESSION_COLUMNS)
        .from(paymentSessions)
        .where(eq(paymentSessions.id, id))
        .limit(1);
      const rows = options?.forUpdate ? await query.for('update') : await query;
      return rows[0] ? mapPaymentSession(rows[0]) : null;
    },

    async insert(input: PaymentSessionInsert): Promise<number> {
      const [result] = await executor.insert(paymentSessions).values({
        bookingId: input.bookingId,
        referenceId: input.referenceId,
        method: input.method,
        amount: String(input.amount),
        status: 'creating',
      });
      return Number(result?.insertId);
    },

    update: updateFields,

    markUnknownIfCreating: (id: number): Promise<boolean> =>
      updateFields(id, { status: 'unknown' }, { onlyStatus: 'creating' }),
  };
}
