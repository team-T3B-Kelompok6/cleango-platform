import {
  mysqlTable,
  bigint,
  varchar,
  timestamp,
  index,
  uniqueIndex,
  foreignKey,
} from 'drizzle-orm/mysql-core';
import { cleanerAssignments } from './cleaner-assignments.js';

export const cleanerEventKeys = mysqlTable(
  'cleaner_event_keys',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    assignmentId: bigint('assignment_id', { unsigned: true, mode: 'number' }).notNull(),
    eventKey: varchar('event_key', { length: 100 }).notNull(),
    kind: varchar('kind', { length: 40 }).notNull(),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_event_keys_created').on(t.createdAt),
    uniqueIndex('uq_event_keys').on(t.assignmentId, t.eventKey),
    foreignKey({
      name: 'fk_event_keys_assignment',
      columns: [t.assignmentId],
      foreignColumns: [cleanerAssignments.id],
    })
      .onDelete('cascade')
      .onUpdate('no action'),
  ]
);
