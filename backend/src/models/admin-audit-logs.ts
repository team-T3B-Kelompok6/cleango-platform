import {
  mysqlTable,
  bigint,
  varchar,
  json,
  timestamp,
  index,
  foreignKey,
} from 'drizzle-orm/mysql-core';
import { users } from './users.js';

export const adminAuditLogs = mysqlTable(
  'admin_audit_logs',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    adminId: bigint('admin_id', { unsigned: true, mode: 'number' }),
    action: varchar('action', { length: 100 }).notNull(),
    entityType: varchar('entity_type', { length: 80 }).notNull(),
    entityId: bigint('entity_id', { unsigned: true, mode: 'number' }),
    oldValues: json('old_values'),
    newValues: json('new_values'),
    ipAddress: varchar('ip_address', { length: 45 }),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_admin_audit_logs_admin').on(t.adminId, t.createdAt),
    index('idx_admin_audit_logs_entity').on(t.entityType, t.entityId, t.createdAt),
    foreignKey({
      name: 'fk_admin_audit_logs_admin',
      columns: [t.adminId],
      foreignColumns: [users.id],
    })
      .onDelete('set null')
      .onUpdate('no action'),
  ]
);
