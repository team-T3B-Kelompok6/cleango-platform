import { sql } from 'drizzle-orm';
import {
  mysqlTable,
  bigint,
  varchar,
  timestamp,
  boolean,
  date,
  datetime,
  mysqlEnum,
  index,
  uniqueIndex,
} from 'drizzle-orm/mysql-core';

export const users = mysqlTable(
  'users',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    name: varchar('name', { length: 120 }).notNull(),
    email: varchar('email', { length: 190 }).notNull(),
    phone: varchar('phone', { length: 30 }),
    gender: mysqlEnum('gender', ['Laki-laki', 'Perempuan']),
    birthDate: date('birth_date'),
    avatarUrl: varchar('avatar_url', { length: 500 }),
    passwordHash: varchar('password_hash', { length: 255 }).notNull(),
    role: mysqlEnum('role', ['customer', 'admin']).notNull().default('customer'),
    authProvider: mysqlEnum('auth_provider', ['local', 'google', 'facebook'])
      .notNull()
      .default('local'),
    isActive: boolean('is_active').notNull().default(sql`1`),
    passwordChangedAt: datetime('password_changed_at', { mode: 'date' }),
    archivedAt: datetime('archived_at', { mode: 'date' }),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow().onUpdateNow(),
  },
  (t) => [
    uniqueIndex('uq_users_email').on(t.email),
    uniqueIndex('uq_users_phone').on(t.phone),
    index('idx_users_role_active').on(t.role, t.isActive),
  ]
);
