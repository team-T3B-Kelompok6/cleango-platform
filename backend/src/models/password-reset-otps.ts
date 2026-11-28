import {
  mysqlTable,
  bigint,
  mysqlEnum,
  varchar,
  datetime,
  tinyint,
  timestamp,
  index,
} from 'drizzle-orm/mysql-core';
import { users } from './users.js';

// Maps the existing table; this declaration does not run DDL or migrate data.
export const passwordResetOtps = mysqlTable(
  'password_reset_otps',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .autoincrement(),
    userId: bigint('user_id', { unsigned: true, mode: 'number' })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    channel: mysqlEnum('channel', ['whatsapp', 'email']).notNull(),
    destination: varchar('destination', { length: 190 }).notNull(),
    codeHash: varchar('code_hash', { length: 255 }).notNull(),
    expiresAt: datetime('expires_at', { mode: 'date' }).notNull(),
    attempts: tinyint('attempts', { unsigned: true }).notNull().default(0),
    providerVerificationSid: varchar('provider_verification_sid', { length: 34 }),
    retryAt: datetime('retry_at', { mode: 'string', fsp: 3 }),
    consumedAt: datetime('consumed_at', { mode: 'date' }),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_password_reset_user_active').on(table.userId, table.consumedAt),
    index('idx_password_reset_expires').on(table.expiresAt),
  ],
);
