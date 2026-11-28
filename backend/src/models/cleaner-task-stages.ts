import { sql } from 'drizzle-orm';
import {
  mysqlTable,
  bigint,
  varchar,
  datetime,
  timestamp,
  boolean,
  decimal,
  foreignKey,
} from 'drizzle-orm/mysql-core';
import { cleanerAssignments } from './cleaner-assignments.js';

export const cleanerTaskStages = mysqlTable(
  'cleaner_task_stages',
  {
    assignmentId: bigint('assignment_id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull(),
    departedAt: datetime('departed_at', { mode: 'date' }),
    arrivedAt: datetime('arrived_at', { mode: 'date' }),
    startedAt: datetime('started_at', { mode: 'date' }),
    completedAt: datetime('completed_at', { mode: 'date' }),
    summary: varchar('summary', { length: 2000 }),
    reportChecked: boolean('report_checked'),
    latitude: decimal('latitude', { precision: 10, scale: 7 }),
    longitude: decimal('longitude', { precision: 10, scale: 7 }),
    locationUpdatedAt: datetime('location_updated_at', { mode: 'date' }),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' })
      .notNull()
      .defaultNow()
      .onUpdateNow(),
  },
  (t) => [
    foreignKey({
      name: 'fk_task_stages_assignment',
      columns: [t.assignmentId],
      foreignColumns: [cleanerAssignments.id],
    })
      .onDelete('cascade')
      .onUpdate('no action'),
  ]
);
