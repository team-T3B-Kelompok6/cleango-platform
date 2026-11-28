import { sql } from 'drizzle-orm';
import {
  mysqlTable,
  bigint,
  varchar,
  text,
  mysqlEnum,
  boolean,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/mysql-core';

export const serviceCategories = mysqlTable(
  'service_categories',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    name: varchar('name', { length: 100 }).notNull(),
    resource: mysqlEnum('resource', ['services', 'faqs']).notNull().default('services'),
    description: text('description'),
    iconUrl: varchar('icon_url', { length: 500 }),
    isActive: boolean('is_active').notNull().default(sql`1`),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow().onUpdateNow(),
  },
  (t) => [
    index('idx_service_categories_active').on(t.isActive),
    uniqueIndex('uq_categories_resource_name').on(t.resource, t.name),
  ]
);
