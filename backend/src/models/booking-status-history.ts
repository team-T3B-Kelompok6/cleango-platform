import {
  mysqlTable,
  bigint,
  varchar,
  mysqlEnum,
  timestamp,
  index,
  foreignKey,
} from 'drizzle-orm/mysql-core';
import { bookings } from './bookings.js';
import { users } from './users.js';
import { cleaners } from './cleaners.js';

export const bookingStatusHistory = mysqlTable(
  'booking_status_history',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    bookingId: bigint('booking_id', { unsigned: true, mode: 'number' }).notNull(),
    status: mysqlEnum('status', [
      'awaiting_payment',
      'confirmed',
      'assigned',
      'departed',
      'en_route',
      'in_progress',
      'completed',
      'cancelled',
      'rescheduled',
    ]).notNull(),
    actorType: mysqlEnum('actor_type', ['system', 'customer', 'admin', 'cleaner']).notNull(),
    actorUserId: bigint('actor_user_id', { unsigned: true, mode: 'number' }),
    actorCleanerId: bigint('actor_cleaner_id', { unsigned: true, mode: 'number' }),
    notes: varchar('notes', { length: 255 }),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    index('fk_booking_history_cleaner').on(t.actorCleanerId),
    index('fk_booking_history_user').on(t.actorUserId),
    index('idx_booking_history_status').on(t.status, t.createdAt),
    index('idx_booking_history_timeline').on(t.bookingId, t.createdAt),
    foreignKey({
      name: 'fk_booking_history_booking',
      columns: [t.bookingId],
      foreignColumns: [bookings.id],
    })
      .onDelete('cascade')
      .onUpdate('no action'),
    foreignKey({
      name: 'fk_booking_history_cleaner',
      columns: [t.actorCleanerId],
      foreignColumns: [cleaners.id],
    })
      .onDelete('set null')
      .onUpdate('no action'),
    foreignKey({
      name: 'fk_booking_history_user',
      columns: [t.actorUserId],
      foreignColumns: [users.id],
    })
      .onDelete('set null')
      .onUpdate('no action'),
  ]
);
