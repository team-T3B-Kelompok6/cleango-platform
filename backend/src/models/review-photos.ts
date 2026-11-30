import {
  mysqlTable,
  bigint,
  varchar,
  smallint,
  index,
  foreignKey,
} from 'drizzle-orm/mysql-core';
import { reviews } from './reviews.js';

export const reviewPhotos = mysqlTable(
  'review_photos',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    reviewId: bigint('review_id', { unsigned: true, mode: 'number' }).notNull(),
    photoUrl: varchar('photo_url', { length: 500 }).notNull(),
    sortOrder: smallint('sort_order', { unsigned: true }).notNull().default(0),
  },
  (t) => [
    index('idx_review_photos_order').on(t.reviewId, t.sortOrder),
    foreignKey({
      name: 'fk_review_photos_review',
      columns: [t.reviewId],
      foreignColumns: [reviews.id],
    })
      .onDelete('cascade')
      .onUpdate('no action'),
  ]
);
