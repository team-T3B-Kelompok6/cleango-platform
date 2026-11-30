import { sql } from 'drizzle-orm';
import {
  mysqlTable,
  bigint,
  varchar,
  text,
  mysqlEnum,
  boolean,
  datetime,
  timestamp,
  decimal,
  int,
  index,
  uniqueIndex,
} from 'drizzle-orm/mysql-core';

export const promos = mysqlTable(
  'promos',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    code: varchar('code', { length: 50 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    description: text('description'),
    discountType: mysqlEnum('discount_type', ['percentage', 'fixed']).notNull(),
    discountValue: decimal('discount_value', { precision: 12, scale: 2 }).notNull(),
    maximumDiscount: decimal('maximum_discount', { precision: 12, scale: 2 }),
    minimumOrder: decimal('minimum_order', { precision: 12, scale: 2 }).notNull().default('0.00'),
    quota: int('quota', { unsigned: true }),
    usedCount: int('used_count', { unsigned: true }).notNull().default(0),
    startsAt: datetime('starts_at', { mode: 'date' }).notNull(),
    endsAt: datetime('ends_at', { mode: 'date' }).notNull(),
    isActive: boolean('is_active').notNull().default(sql`1`),
    scope: mysqlEnum('scope', ['all', 'services']).notNull().default('all'),
    serviceIds: text('service_ids'),
    perCustomerLimit: int('per_customer_limit', { unsigned: true }).notNull().default(1),
    stackable: boolean('stackable').notNull().default(sql`0`),
    bannerUrl: varchar('banner_url', { length: 500 }),
    deactivatedAt: datetime('deactivated_at', { mode: 'date' }),
    archivedAt: datetime('archived_at', { mode: 'date' }),
    notifiedAt: datetime('notified_at', { mode: 'date' }),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow().onUpdateNow(),
  },
  (t) => [
    uniqueIndex('uq_promos_code').on(t.code),
    index('idx_promos_active_period').on(t.isActive, t.startsAt, t.endsAt),
  ]
);
