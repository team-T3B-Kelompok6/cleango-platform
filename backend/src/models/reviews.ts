import { sql } from 'drizzle-orm';
import {
  mysqlTable,
  bigint,
  tinyint,
  text,
  timestamp,
  index,
  uniqueIndex,
  foreignKey,
  check,
} from 'drizzle-orm/mysql-core';
import { bookings } from './bookings.js';
import { users } from './users.js';
import { services } from './services.js';
import { cleaners } from './cleaners.js';

export const reviews = mysqlTable(
  'reviews',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    bookingId: bigint('booking_id', { unsigned: true, mode: 'number' }).notNull(),
    customerId: bigint('customer_id', { unsigned: true, mode: 'number' }).notNull(),
    serviceId: bigint('service_id', { unsigned: true, mode: 'number' }).notNull(),
    cleanerId: bigint('cleaner_id', { unsigned: true, mode: 'number' }),
    rating: tinyint('rating', { unsigned: true }).notNull(),
    comment: text('comment'),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' })
      .notNull()
      .defaultNow()
      .onUpdateNow(),
  },
  (t) => [
    index('fk_reviews_customer').on(t.customerId),
    index('idx_reviews_cleaner').on(t.cleanerId, t.createdAt),
    index('idx_reviews_service').on(t.serviceId, t.createdAt),
    uniqueIndex('uq_reviews_booking').on(t.bookingId),
    foreignKey({
      name: 'fk_reviews_booking',
      columns: [t.bookingId],
      foreignColumns: [bookings.id],
    })
      .onDelete('no action')
      .onUpdate('no action'),
    foreignKey({
      name: 'fk_reviews_cleaner',
      columns: [t.cleanerId],
      foreignColumns: [cleaners.id],
    })
      .onDelete('set null')
      .onUpdate('no action'),
    foreignKey({
      name: 'fk_reviews_customer',
      columns: [t.customerId],
      foreignColumns: [users.id],
    })
      .onDelete('no action')
      .onUpdate('no action'),
    foreignKey({
      name: 'fk_reviews_service',
      columns: [t.serviceId],
      foreignColumns: [services.id],
    })
      .onDelete('no action')
      .onUpdate('no action'),
    check('chk_reviews_rating', sql`(\`rating\` between 1 and 5)`),
  ]
);
