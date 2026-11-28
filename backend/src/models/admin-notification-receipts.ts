import { sql } from 'drizzle-orm';
import {
  mysqlTable,
  bigint,
  datetime,
  primaryKey,
  index,
  foreignKey,
} from 'drizzle-orm/mysql-core';
import { users } from './users.js';
import { bookings } from './bookings.js';

export const adminNotificationReceipts = mysqlTable(
  'admin_notification_receipts',
  {
    adminId: bigint('admin_id', { unsigned: true, mode: 'number' }).notNull(),
    bookingId: bigint('booking_id', { unsigned: true, mode: 'number' }).notNull(),
    readAt: datetime('read_at', { mode: 'date' }).notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (t) => [
    index('fk_admin_notification_receipts_booking').on(t.bookingId),
    primaryKey({ columns: [t.adminId, t.bookingId] }),
    foreignKey({
      name: 'fk_admin_notification_receipts_admin',
      columns: [t.adminId],
      foreignColumns: [users.id],
    })
      .onDelete('cascade')
      .onUpdate('no action'),
    foreignKey({
      name: 'fk_admin_notification_receipts_booking',
      columns: [t.bookingId],
      foreignColumns: [bookings.id],
    })
      .onDelete('cascade')
      .onUpdate('no action'),
  ]
);
