import { sql } from 'drizzle-orm';
import {
  mysqlTable,
  bigint,
  varchar,
  text,
  boolean,
  timestamp,
  datetime,
  mysqlEnum,
  index,
  uniqueIndex,
  foreignKey,
} from 'drizzle-orm/mysql-core';
import { users } from './users.js';
import { bookings } from './bookings.js';

export const notifications = mysqlTable(
  'notifications',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    recipientUserId: bigint('recipient_user_id', { unsigned: true, mode: 'number' }).notNull(),
    bookingId: bigint('booking_id', { unsigned: true, mode: 'number' }),
    promoId: bigint('promo_id', { unsigned: true, mode: 'number' }),
    type: mysqlEnum('type', ['order', 'payment', 'promo', 'risk_alert', 'system']).notNull(),
    channel: mysqlEnum('channel', ['in_app', 'push', 'whatsapp']).notNull().default('in_app'),
    title: varchar('title', { length: 150 }).notNull(),
    message: text('message').notNull(),
    deliveryStatus: mysqlEnum('delivery_status', ['pending', 'sent', 'failed'])
      .notNull()
      .default('pending'),
    isRead: boolean('is_read').notNull().default(sql`0`),
    sentAt: datetime('sent_at', { mode: 'date' }),
    readAt: datetime('read_at', { mode: 'date' }),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_notifications_booking').on(t.bookingId),
    index('idx_notifications_created').on(t.createdAt),
    index('idx_notifications_delivery').on(t.deliveryStatus, t.createdAt),
    index('idx_notifications_inbox').on(t.recipientUserId, t.isRead, t.createdAt),
    index('idx_notifications_promo').on(t.promoId),
    uniqueIndex('uq_notifications_promo').on(t.recipientUserId, t.promoId),
    foreignKey({
      name: 'fk_notifications_booking',
      columns: [t.bookingId],
      foreignColumns: [bookings.id],
    })
      .onDelete('cascade')
      .onUpdate('no action'),
    foreignKey({
      name: 'fk_notifications_recipient',
      columns: [t.recipientUserId],
      foreignColumns: [users.id],
    })
      .onDelete('cascade')
      .onUpdate('no action'),
  ]
);
