import { and, asc, count, desc, eq, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { db } from '../config/database.js';
import { notifications } from '../models/notifications.js';
import { bookings } from '../models/bookings.js';
import { payments } from '../models/payments.js';
import { bookingRefundDeadline } from './booking-read.repository.js';
import { promos } from '../models/promos.js';
import { users } from '../models/users.js';
import { visiblePromo } from './promo.repository.js';
import type {
  Notification,
  NotificationExecutor,
  NotificationInsert,
  NotificationType,
  PromoNotificationInsert,
} from '../types/notification.js';

const NOTIFICATION_COLUMNS = {
  id: notifications.id,
  type: notifications.type,
  title: notifications.title,
  message: notifications.message,
  isRead: notifications.isRead,
  createdAt: notifications.createdAt,
  bookingId: notifications.bookingId,
} as const;

export async function findRefundDeadlineForNotification(
  executor: NotificationExecutor, userId: number, bookingId: number,
): Promise<Date | null> {
  const [booking] = await executor.select({ deadline: bookingRefundDeadline })
    .from(bookings)
    .innerJoin(payments, eq(payments.bookingId, bookings.id))
    .where(and(eq(bookings.id, bookingId), eq(bookings.customerId, userId)))
    .limit(1);
  return booking?.deadline ?? null;
}

type NotificationRow = {
  id: number;
  type: NotificationType;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: Date;
  bookingId: number | null;
};

// Aturan visibilitas legacy: non-promo selalu terlihat; promo hanya bila baris promo
// ada, aktif, dalam periode berjalan, dan kuota belum habis.
function promoVisible() {
  return or(
    ne(notifications.type, 'promo'),
    and(
      isNotNull(promos.id),
      isNotNull(promos.notifiedAt),
      visiblePromo,
      or(isNull(promos.quota), lt(promos.usedCount, promos.quota)),
    ),
  );
}

function toNotification(row: NotificationRow): Notification {
  return {
    id: String(row.id),
    type: row.type,
    title: row.title,
    message: row.message,
    isRead: row.isRead,
    createdAt: row.createdAt.toISOString(),
    bookingId: row.bookingId === null ? null : String(row.bookingId),
  };
}

export async function listNotifications(userId: number): Promise<Notification[]> {
  const rows = await db
    .select(NOTIFICATION_COLUMNS)
    .from(notifications)
    .leftJoin(promos, eq(notifications.promoId, promos.id))
    .where(and(eq(notifications.recipientUserId, userId), promoVisible()))
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .limit(100);
  return rows.map(toNotification);
}

export async function countUnreadNotifications(userId: number): Promise<number> {
  const counts = await countUnreadByCategory(userId);
  return counts.orders + counts.promo;
}

export async function countUnreadByCategory(userId: number) {
  const rows = await db
    .select({ type: notifications.type, total: count() })
    .from(notifications)
    .leftJoin(promos, eq(notifications.promoId, promos.id))
    .where(
      and(
        eq(notifications.recipientUserId, userId),
        eq(notifications.isRead, false),
        promoVisible(),
      ),
    )
    .groupBy(notifications.type);
  const promo = rows.find((row) => row.type === 'promo')?.total ?? 0;
  return { orders: rows.reduce((total, row) => total + row.total, 0) - promo, promo };
}

export async function markNotificationRead(userId: number, id: number): Promise<boolean> {
  const [result] = await db
    .update(notifications)
    .set({ isRead: true, readAt: sql`NOW()` })
    .where(and(eq(notifications.id, id), eq(notifications.recipientUserId, userId)));
  return (result?.affectedRows ?? 0) > 0;
}

/** Tandai seluruh notifikasi milik satu pelanggan sebagai sudah dibaca. */
export async function markAllNotificationsRead(userId: number): Promise<number> {
  const [result] = await db
    .update(notifications)
    .set({ isRead: true, readAt: sql`NOW()` })
    .where(and(eq(notifications.recipientUserId, userId), eq(notifications.isRead, false)));
  return result?.affectedRows ?? 0;
}

export async function insertNotification(
  executor: NotificationExecutor,
  values: NotificationInsert,
): Promise<number> {
  const [result] = await executor.insert(notifications).values({
    recipientUserId: values.userId,
    bookingId: values.bookingId,
    promoId: values.promoId ?? null,
    type: values.type,
    title: values.title,
    message: values.message,
  });
  return Number(result.insertId);
}

// Satu INSERT ... SELECT atomik untuk seluruh customer aktif; unique
// (recipient_user_id, promo_id) memicu reset baca/tanggal seperti legacy.
export async function upsertPromoNotifications(
  executor: NotificationExecutor,
  values: PromoNotificationInsert,
): Promise<number> {
  const [result] = await executor
    .insert(notifications)
    .select(sql`
      SELECT NULL, ${users.id}, NULL, ${values.promoId}, 'promo', 'in_app',
        ${values.title}, ${values.message}, 'pending', FALSE, NULL, NULL, NOW()
      FROM ${users}
      WHERE ${users.role} = 'customer' AND ${users.isActive} = TRUE
    `)
    .onDuplicateKeyUpdate({
      set: {
        title: sql`VALUES(title)`,
        message: sql`VALUES(message)`,
        isRead: sql`FALSE`,
        readAt: sql`NULL`,
        createdAt: sql`NOW()`,
      },
    });
  return Number(result.affectedRows ?? 0);
}

// Satu batch terurut; loop 1000 milik service.
export async function purgeOldNotificationsBatch(
  executor: NotificationExecutor,
): Promise<number> {
  const [result] = await executor
    .delete(notifications)
    .where(sql`${notifications.createdAt} < DATE_SUB(NOW(), INTERVAL 1 MONTH)`)
    .orderBy(asc(notifications.createdAt))
    .limit(1000);
  return Number(result?.affectedRows ?? 0);
}
