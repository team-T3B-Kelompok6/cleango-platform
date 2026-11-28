import { sql } from 'drizzle-orm';
import {
  mysqlTable,
  bigint,
  varchar,
  text,
  timestamp,
  datetime,
  decimal,
  smallint,
  date,
  time,
  mysqlEnum,
  index,
  uniqueIndex,
  foreignKey,
} from 'drizzle-orm/mysql-core';
import { users } from './users.js';
import { addresses } from './addresses.js';
import { services } from './services.js';
import { promos } from './promos.js';

export const bookings = mysqlTable(
  'bookings',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    bookingCode: varchar('booking_code', { length: 32 }).notNull(),
    customerId: bigint('customer_id', { unsigned: true, mode: 'number' }).notNull(),
    serviceId: bigint('service_id', { unsigned: true, mode: 'number' }).notNull(),
    addressId: bigint('address_id', { unsigned: true, mode: 'number' }).notNull(),
    promoId: bigint('promo_id', { unsigned: true, mode: 'number' }),
    scheduledDate: date('scheduled_date', { mode: 'date' }).notNull(),
    scheduledStartTime: time('scheduled_start_time').notNull(),
    scheduledEndTime: time('scheduled_end_time'),
    customerNotes: text('customer_notes'),
    servicePrice: decimal('service_price', { precision: 12, scale: 2 }).notNull(),
    serviceDurationMinutes: smallint('service_duration_minutes', { unsigned: true }).notNull().default(0),
    platformFee: decimal('platform_fee', { precision: 12, scale: 2 }).notNull().default('0.00'),
    discountAmount: decimal('discount_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    totalAmount: decimal('total_amount', { precision: 12, scale: 2 }).notNull(),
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
    ])
      .notNull()
      .default('awaiting_payment'),
    holdUntil: datetime('hold_until', { mode: 'date' }),
    cancellationReason: varchar('cancellation_reason', { length: 255 }),
    completedAt: datetime('completed_at', { mode: 'date' }),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow().onUpdateNow(),
  },
  (t) => [
    index('fk_bookings_address').on(t.addressId),
    index('fk_bookings_promo').on(t.promoId),
    index('idx_bookings_customer_status').on(t.customerId, t.status),
    index('idx_bookings_schedule').on(t.scheduledDate, t.scheduledStartTime),
    index('idx_bookings_service').on(t.serviceId),
    index('idx_bookings_status_created').on(t.status, t.createdAt),
    uniqueIndex('uq_bookings_code').on(t.bookingCode),
    foreignKey({
      name: 'fk_bookings_address',
      columns: [t.addressId],
      foreignColumns: [addresses.id],
    })
      .onDelete('no action')
      .onUpdate('no action'),
    foreignKey({
      name: 'fk_bookings_customer',
      columns: [t.customerId],
      foreignColumns: [users.id],
    })
      .onDelete('no action')
      .onUpdate('no action'),
    foreignKey({
      name: 'fk_bookings_promo',
      columns: [t.promoId],
      foreignColumns: [promos.id],
    })
      .onDelete('set null')
      .onUpdate('no action'),
    foreignKey({
      name: 'fk_bookings_service',
      columns: [t.serviceId],
      foreignColumns: [services.id],
    })
      .onDelete('no action')
      .onUpdate('no action'),
  ]
);
