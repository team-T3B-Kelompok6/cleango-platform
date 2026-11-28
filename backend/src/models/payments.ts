import { sql } from 'drizzle-orm';
import {
  mysqlTable,
  bigint,
  varchar,
  mysqlEnum,
  decimal,
  datetime,
  timestamp,
  index,
  uniqueIndex,
  foreignKey,
  check,
} from 'drizzle-orm/mysql-core';
import { bookings } from './bookings.js';

export const payments = mysqlTable(
  'payments',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    bookingId: bigint('booking_id', { unsigned: true, mode: 'number' }).notNull(),
    method: mysqlEnum('method', ['dana', 'gopay', 'qris', 'cash']).notNull(),
    amount: decimal('amount', { precision: 12, scale: 2 }).notNull(),
    status: mysqlEnum('status', ['pending', 'paid', 'failed', 'expired', 'refunded'])
      .notNull()
      .default('pending'),
    gatewayReference: varchar('gateway_reference', { length: 150 }),
    paidAt: datetime('paid_at', { mode: 'date' }),
    failedReason: varchar('failed_reason', { length: 255 }),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' })
      .notNull()
      .defaultNow()
      .onUpdateNow(),
  },
  (t) => [
    index('idx_payments_status_created').on(t.status, t.createdAt),
    uniqueIndex('uq_payments_booking').on(t.bookingId),
    uniqueIndex('uq_payments_gateway_reference').on(t.gatewayReference),
    foreignKey({
      name: 'fk_payments_booking',
      columns: [t.bookingId],
      foreignColumns: [bookings.id],
    })
      .onDelete('no action')
      .onUpdate('no action'),
    check('chk_payments_amount', sql`(\`amount\` >= 0)`),
  ]
);
