import { sql } from 'drizzle-orm';
import {
  mysqlTable,
  bigint,
  varchar,
  text,
  boolean,
  datetime,
  timestamp,
  decimal,
  smallint,
  index,
  uniqueIndex,
  foreignKey,
} from 'drizzle-orm/mysql-core';
import { serviceCategories } from './service-categories.js';

export const services = mysqlTable(
  'services',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    categoryId: bigint('category_id', { unsigned: true, mode: 'number' }).notNull(),
    name: varchar('name', { length: 150 }).notNull(),
    slug: varchar('slug', { length: 180 }).notNull(),
    description: text('description'),
    price: decimal('price', { precision: 12, scale: 2 }).notNull(),
    durationMinutes: smallint('duration_minutes', { unsigned: true }).notNull(),
    durationLabel: varchar('duration_label', { length: 80 }),
    imageUrl: varchar('image_url', { length: 500 }),
    isActive: boolean('is_active').notNull().default(sql`1`),
    archivedAt: datetime('archived_at', { mode: 'date' }),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow().onUpdateNow(),
  },
  (t) => [
    index('idx_services_category_active').on(t.categoryId, t.isActive),
    index('idx_services_name').on(t.name),
    uniqueIndex('uq_services_category_name').on(t.categoryId, t.name),
    uniqueIndex('uq_services_slug').on(t.slug),
    foreignKey({
      name: 'fk_services_category',
      columns: [t.categoryId],
      foreignColumns: [serviceCategories.id],
    })
      .onDelete('no action')
      .onUpdate('no action'),
  ]
);
