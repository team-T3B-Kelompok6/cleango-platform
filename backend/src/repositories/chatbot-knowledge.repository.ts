import { and, count, desc, eq, or, sql } from 'drizzle-orm';
import { bookings } from '../models/bookings.js';
import { payments } from '../models/payments.js';
import { promos } from '../models/promos.js';
import { services } from '../models/services.js';
import { users } from '../models/users.js';
import type {
  ChatOrder,
  ChatPromo,
  ChatbotKnowledgeExecutor,
  PromoRow,
} from '../types/chatbot-knowledge.js';

export type { ChatbotKnowledgeExecutor } from '../types/chatbot-knowledge.js';

// Alias kolom mengikuti nama field DTO legacy.
const PROMO_COLUMNS = {
  code: promos.code,
  name: promos.name,
  description: promos.description,
  discountType: promos.discountType,
  discountValue: promos.discountValue,
  maximumDiscount: promos.maximumDiscount,
  minimumOrder: promos.minimumOrder,
  endsAt: sql<string>`DATE_FORMAT(${promos.endsAt}, '%Y-%m-%d %H:%i:%s')`,
} as const;

const ORDER_COLUMNS = {
  bookingCode: bookings.bookingCode,
  service: services.name,
  status: bookings.status,
  date: sql<string>`DATE_FORMAT(${bookings.scheduledDate}, '%Y-%m-%d')`,
  time: sql<string>`TIME_FORMAT(${bookings.scheduledStartTime}, '%H:%i')`,
  paymentStatus: payments.status,
  paymentMethod: payments.method,
} as const;

function mapPromo(row: PromoRow): ChatPromo {
  return {
    code: row.code,
    name: row.name,
    description: row.description,
    discountType: row.discountType,
    // Decimal dipetakan ke number seperti hasil pool.query legacy.
    discountValue: Number(row.discountValue),
    maximumDiscount:
      row.maximumDiscount === null ? null : Number(row.maximumDiscount),
    minimumOrder: Number(row.minimumOrder),
    endsAt: row.endsAt,
  };
}

export function createChatbotKnowledgeRepository(
  executor: ChatbotKnowledgeExecutor,
) {
  return {
    async countChatOrders(customerId: number) {
      const rows = await executor.select({ status: bookings.status, total: count() })
        .from(bookings)
        .innerJoin(users, and(eq(users.id, bookings.customerId), eq(users.isActive, true)))
        .where(eq(bookings.customerId, customerId))
        .groupBy(bookings.status);
      const totals = { ongoing: 0, cancelled: 0, completed: 0, all: 0 };
      for (const { status, total } of rows) {
        totals.all += total;
        if (status === 'cancelled') totals.cancelled += total;
        else if (status === 'completed') totals.completed += total;
        else if (status !== 'awaiting_payment') totals.ongoing += total;
      }
      return totals;
    },

    async listChatPromos(): Promise<ChatPromo[]> {
      const rows = await executor
        .select(PROMO_COLUMNS)
        .from(promos)
        .where(
          and(
            eq(promos.isActive, true),
            sql`${promos.startsAt} <= NOW()`,
            sql`${promos.endsAt} > NOW()`,
            sql`(${promos.quota} IS NULL OR ${promos.usedCount} < ${promos.quota})`,
          ),
        )
        .orderBy(promos.endsAt, promos.id)
        .limit(20);
      return rows.map(mapPromo);
    },

    // Ownership dan status akun dipaksakan di SQL sebelum data keluar.
    async listChatOrders(
      customerId: number,
      limit: number,
      offset: number,
      reference?: string,
    ): Promise<ChatOrder[]> {
      const value = reference ?? null;
      const ownership = and(
        eq(bookings.customerId, customerId),
        eq(users.isActive, true),
      );
      const where =
        value === null
          ? ownership
          : and(
              ownership,
              or(
                eq(bookings.bookingCode, value),
                sql`CAST(${bookings.id} AS CHAR) = ${value}`,
              ),
            );

      const rows = await executor
        .select(ORDER_COLUMNS)
        .from(bookings)
        .innerJoin(users, and(eq(users.id, bookings.customerId), eq(users.isActive, true)))
        .innerJoin(services, eq(services.id, bookings.serviceId))
        .leftJoin(payments, eq(payments.bookingId, bookings.id))
        .where(where)
        .orderBy(desc(bookings.createdAt), desc(bookings.id))
        .limit(limit).offset(offset);

      return rows.map((row) => ({
        ...row,
        paymentStatus: row.paymentStatus ?? null,
        paymentMethod: row.paymentMethod ?? null,
      }));
    },
  };
}
