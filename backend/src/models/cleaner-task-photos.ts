import {
  mysqlTable,
  bigint,
  char,
  varchar,
  timestamp,
  mysqlEnum,
  index,
  foreignKey,
} from 'drizzle-orm/mysql-core';
import { cleanerAssignments } from './cleaner-assignments.js';

export const cleanerTaskPhotos = mysqlTable(
  'cleaner_task_photos',
  {
    id: char('id', { length: 36 }).primaryKey().notNull(),
    assignmentId: bigint('assignment_id', { unsigned: true, mode: 'number' }).notNull(),
    mimeType: mysqlEnum('mime_type', ['image/png', 'image/jpeg']).notNull(),
    storagePath: varchar('storage_path', { length: 255 }).notNull(),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_task_photos_assignment').on(t.assignmentId, t.createdAt),
    foreignKey({
      name: 'fk_task_photos_assignment',
      columns: [t.assignmentId],
      foreignColumns: [cleanerAssignments.id],
    })
      .onDelete('cascade')
      .onUpdate('no action'),
  ]
);
