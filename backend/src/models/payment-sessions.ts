import {
  mysqlTable,
  bigint,
  varchar,
  text,
  mysqlEnum,
  decimal,
  datetime,
  timestamp,
  index,
  uniqueIndex,
  foreignKey,
} from 'drizzle-orm/mysql-core';
import { bookings } from './bookings.js';

export const paymentSessions = mysqlTable(
  'payment_sessions',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    bookingId: bigint('booking_id', { unsigned: true, mode: 'number' }).notNull(),
    referenceId: varchar('reference_id', { length: 64 }).notNull(),
    sessionId: varchar('session_id', { length: 255 }),
    method: mysqlEnum('method', ['qris', 'dana', 'gopay']).notNull(),
    amount: decimal('amount', { precision: 12, scale: 2 }).notNull(),
    checkoutUrl: text('checkout_url'),
    expiresAt: datetime('expires_at', { mode: 'date' }),
    status: mysqlEnum('status', ['creating', 'active', 'completed', 'expired', 'canceled', 'unknown'])
      .notNull()
      .default('creating'),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' })
      .notNull()
      .defaultNow()
      .onUpdateNow(),
  },
  (t) => [
    index('idx_payment_sessions_booking_id').on(t.bookingId),
    uniqueIndex('uq_payment_sessions_reference_id').on(t.referenceId),
    uniqueIndex('uq_payment_sessions_session_id').on(t.sessionId),
    foreignKey({
      name: 'fk_payment_sessions_booking',
      columns: [t.bookingId],
      foreignColumns: [bookings.id],
    })
      .onDelete('cascade')
      .onUpdate('no action'),
  ]
);
