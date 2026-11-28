import { sql } from 'drizzle-orm';
import {
  mysqlTable,
  bigint,
  char,
  varchar,
  datetime,
  timestamp,
  mysqlEnum,
  index,
  uniqueIndex,
  foreignKey,
  check,
} from 'drizzle-orm/mysql-core';
import { bookings } from './bookings.js';
import { cleaners } from './cleaners.js';
import { users } from './users.js';

export const cleanerAssignments = mysqlTable(
  'cleaner_assignments',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    bookingId: bigint('booking_id', { unsigned: true, mode: 'number' }).notNull(),
    cleanerId: bigint('cleaner_id', { unsigned: true, mode: 'number' }).notNull(),
    assignedBy: bigint('assigned_by', { unsigned: true, mode: 'number' }),
    assignedAt: datetime('assigned_at', { mode: 'date' })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    linkTokenHash: char('link_token_hash', { length: 64 }).notNull(),
    linkTokenEnc: varchar('link_token_enc', { length: 512 }),
    linkExpiresAt: datetime('link_expires_at', { mode: 'date' }).notNull(),
    linkStatus: mysqlEnum('link_status', ['active', 'expired', 'revoked', 'completed'])
      .notNull()
      .default('active'),
    locationSharingStartedAt: datetime('location_sharing_started_at', { mode: 'date' }),
    locationSharingEndedAt: datetime('location_sharing_ended_at', { mode: 'date' }),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' })
      .notNull()
      .defaultNow()
      .onUpdateNow(),
  },
  (t) => [
    index('fk_assignments_admin').on(t.assignedBy),
    index('idx_assignments_cleaner').on(t.cleanerId, t.assignedAt),
    index('idx_assignments_link_status').on(t.linkStatus, t.linkExpiresAt),
    uniqueIndex('uq_assignments_booking').on(t.bookingId),
    uniqueIndex('uq_assignments_token_hash').on(t.linkTokenHash),
    foreignKey({
      name: 'fk_assignments_admin',
      columns: [t.assignedBy],
      foreignColumns: [users.id],
    })
      .onDelete('no action')
      .onUpdate('no action'),
    foreignKey({
      name: 'fk_assignments_booking',
      columns: [t.bookingId],
      foreignColumns: [bookings.id],
    })
      .onDelete('cascade')
      .onUpdate('no action'),
    foreignKey({
      name: 'fk_assignments_cleaner',
      columns: [t.cleanerId],
      foreignColumns: [cleaners.id],
    })
      .onDelete('no action')
      .onUpdate('no action'),
    check('chk_assignments_expiry', sql`(\`link_expires_at\` > \`assigned_at\`)`),
  ]
);
