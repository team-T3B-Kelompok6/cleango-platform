import {
  mysqlTable,
  bigint,
  varchar,
  timestamp,
  index,
  foreignKey,
  customType,
} from 'drizzle-orm/mysql-core';
import { users } from './users.js';

const tokenHash = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'binary(32)',
  fromDriver: (value) => value,
});

export const customerPushDevices = mysqlTable(
  'customer_push_devices',
  {
    tokenHash: tokenHash('token_hash').primaryKey().notNull(),
    userId: bigint('user_id', { unsigned: true, mode: 'number' }).notNull(),
    token: varchar('token', { length: 4096 }).notNull(),
    updatedAt: timestamp('updated_at', { mode: 'date' })
      .notNull()
      .defaultNow()
      .onUpdateNow(),
  },
  (t) => [
    index('idx_customer_push_devices_user_id').on(t.userId),
    foreignKey({
      name: 'fk_customer_push_devices_user',
      columns: [t.userId],
      foreignColumns: [users.id],
    })
      .onDelete('cascade')
      .onUpdate('no action'),
  ]
);
