import { and, count, desc, eq, or, sql } from 'drizzle-orm';
import { bookings } from '../models/bookings.js';
import { payments } from '../models/payments.js';
import { promos } from '../models/promos.js';
import { services } from '../models/services.js';
import { users } from '../models/users.js';
import { cleaners } from '../models/cleaners.js';
import { cleanerAssignments } from '../models/cleaner-assignments.js';
import { cleanerTaskStages } from '../models/cleaner-task-stages.js';
import type {
  ChatOrder,
  ChatOrderGroup,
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
  servicePrice: sql<number>`${bookings.servicePrice}`.mapWith(Number),
  platformFee: sql<number>`${bookings.platformFee}`.mapWith(Number),
  discountAmount: sql<number>`${bookings.discountAmount}`.mapWith(Number),
  totalAmount: sql<number>`${bookings.totalAmount}`.mapWith(Number),
  serviceDurationMinutes: bookings.serviceDurationMinutes,
  startedAtMs: sql<number | null>`UNIX_TIMESTAMP(${cleanerTaskStages.startedAt}) * 1000`.mapWith(Number),
  cleanerName: cleaners.name,
} as const;

// One classification for the list and totals, including legacy cash bookings.
const ORDER_GROUP = sql<ChatOrderGroup>`CASE
  WHEN ${bookings.status} IN ('completed', 'cancelled', 'rescheduled') THEN ${bookings.status}
  WHEN ${bookings.status} = 'awaiting_payment'
    AND COALESCE(${payments.method}, '') <> 'cash'
    AND COALESCE(${payments.status}, '') <> 'paid' THEN 'awaiting'
  ELSE 'ongoing'
END`;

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
      const rows = await executor.select({ group: ORDER_GROUP, total: count() })
        .from(bookings)
        .innerJoin(users, and(eq(users.id, bookings.customerId), eq(users.isActive, true)))
        .leftJoin(payments, eq(payments.bookingId, bookings.id))
        .where(eq(bookings.customerId, customerId))
        .groupBy(ORDER_GROUP);
      const totals = { ongoing: 0, awaiting: 0, cancelled: 0, completed: 0, rescheduled: 0, all: 0 };
      for (const { group, total } of rows) {
        totals.all += total;
        totals[group] += total;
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
      group?: ChatOrderGroup,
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
        .leftJoin(cleanerAssignments, eq(cleanerAssignments.bookingId, bookings.id))
        .leftJoin(cleaners, eq(cleaners.id, cleanerAssignments.cleanerId))
        .leftJoin(cleanerTaskStages, eq(cleanerTaskStages.assignmentId, cleanerAssignments.id))
        .where(and(where, group ? eq(ORDER_GROUP, group) : undefined))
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
