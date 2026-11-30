import {
  mysqlTable,
  bigint,
  varchar,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/mysql-core';

export const banners = mysqlTable(
  'banners',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    imageUrl: varchar('image_url', { length: 255 }).notNull(),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('uq_banners_image_url').on(t.imageUrl)]
);
