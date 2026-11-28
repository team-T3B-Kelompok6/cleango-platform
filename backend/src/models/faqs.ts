import { sql } from 'drizzle-orm';
import {
  mysqlTable,
  bigint,
  varchar,
  text,
  int,
  smallint,
  boolean,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/mysql-core';

export const faqs = mysqlTable(
  'faqs',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    category: varchar('category', { length: 100 }),
    viewCount: int('view_count', { unsigned: true }).notNull().default(0),
    question: varchar('question', { length: 255 }).notNull(),
    answer: text('answer').notNull(),
    sortOrder: smallint('sort_order', { unsigned: true }).notNull().default(0),
    isActive: boolean('is_active').notNull().default(sql`1`),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow().onUpdateNow(),
  },
  (t) => [
    index('idx_faqs_active_order').on(t.isActive, t.sortOrder),
    uniqueIndex('uq_faqs_question').on(t.question),
  ]
);
