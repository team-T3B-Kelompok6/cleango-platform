import { sql } from 'drizzle-orm';
import {
  mysqlTable,
  bigint,
  decimal,
  timestamp,
  mysqlEnum,
  index,
  uniqueIndex,
  foreignKey,
  check,
} from 'drizzle-orm/mysql-core';
import { users } from './users.js';
import { bookings } from './bookings.js';
import { promos } from './promos.js';

export const promoUsages = mysqlTable(
  'promo_usages',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    promoId: bigint('promo_id', { unsigned: true, mode: 'number' }).notNull(),
    bookingId: bigint('booking_id', { unsigned: true, mode: 'number' }).notNull(),
    userId: bigint('user_id', { unsigned: true, mode: 'number' }).notNull(),
    discountAmount: decimal('discount_amount', {
      precision: 12,
      scale: 2,
      mode: 'string',
    }).notNull(),
    usedAt: timestamp('used_at', { mode: 'date' }).notNull().defaultNow(),
    status: mysqlEnum('status', ['reserved', 'redeemed', 'released'])
      .notNull()
      .default('reserved'),
  },
  (t) => [
    index('idx_promo_usages_promo').on(t.promoId, t.usedAt),
    index('idx_promo_usages_user').on(t.userId, t.usedAt),
    uniqueIndex('uq_promo_usages_booking').on(t.bookingId),
    check('chk_promo_usages_amount', sql`${t.discountAmount} >= 0`),
    foreignKey({
      name: 'fk_promo_usages_booking',
      columns: [t.bookingId],
      foreignColumns: [bookings.id],
    })
      .onDelete('cascade')
      .onUpdate('no action'),
    foreignKey({
      name: 'fk_promo_usages_promo',
      columns: [t.promoId],
      foreignColumns: [promos.id],
    })
      .onDelete('no action')
      .onUpdate('no action'),
    foreignKey({
      name: 'fk_promo_usages_user',
      columns: [t.userId],
      foreignColumns: [users.id],
    })
      .onDelete('no action')
      .onUpdate('no action'),
  ]
);
