import { sql } from 'drizzle-orm';
import {
  mysqlTable,
  bigint,
  datetime,
  decimal,
  index,
  foreignKey,
} from 'drizzle-orm/mysql-core';
import { cleanerAssignments } from './cleaner-assignments.js';

export const cleanerLocations = mysqlTable(
  'cleaner_locations',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    assignmentId: bigint('assignment_id', { unsigned: true, mode: 'number' }).notNull(),
    latitude: decimal('latitude', { precision: 10, scale: 7 }).notNull(),
    longitude: decimal('longitude', { precision: 10, scale: 7 }).notNull(),
    accuracyMeters: decimal('accuracy_meters', { precision: 8, scale: 2 }),
    recordedAt: datetime('recorded_at', { mode: 'date' })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (t) => [
    index('idx_cleaner_locations_timeline').on(t.assignmentId, t.recordedAt),
    foreignKey({
      name: 'fk_cleaner_locations_assignment',
      columns: [t.assignmentId],
      foreignColumns: [cleanerAssignments.id],
    })
      .onDelete('cascade')
      .onUpdate('no action'),
  ]
);
