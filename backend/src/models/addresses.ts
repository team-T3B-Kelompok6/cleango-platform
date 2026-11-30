import { sql } from 'drizzle-orm';
import {
  mysqlTable,
  bigint,
  varchar,
  text,
  boolean,
  timestamp,
  decimal,
  index,
  foreignKey,
} from 'drizzle-orm/mysql-core';
import { users } from './users.js';

export const addresses = mysqlTable(
  'addresses',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    userId: bigint('user_id', { unsigned: true, mode: 'number' }).notNull(),
    label: varchar('label', { length: 80 }).notNull(),
    recipientName: varchar('recipient_name', { length: 120 }).notNull(),
    recipientPhone: varchar('recipient_phone', { length: 30 }).notNull(),
    streetAddress: text('street_address').notNull(),
    city: varchar('city', { length: 100 }).notNull().default('Malang'),
    province: varchar('province', { length: 100 }).notNull().default('Jawa Timur'),
    postalCode: varchar('postal_code', { length: 15 }),
    landmark: varchar('landmark', { length: 255 }),
    latitude: decimal('latitude', { precision: 10, scale: 7 }),
    longitude: decimal('longitude', { precision: 10, scale: 7 }),
    archivedAt: timestamp('archived_at', { mode: 'date' }),
    isPrimary: boolean('is_primary').notNull().default(sql`0`),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow().onUpdateNow(),
  },
  (t) => [
    index('idx_addresses_coordinates').on(t.latitude, t.longitude),
    index('idx_addresses_user').on(t.userId),
    foreignKey({
      name: 'fk_addresses_user',
      columns: [t.userId],
      foreignColumns: [users.id],
    })
      .onDelete('cascade')
      .onUpdate('no action'),
  ]
);
