import {
  mysqlTable,
  bigint,
  varchar,
  smallint,
  index,
  uniqueIndex,
  foreignKey,
} from 'drizzle-orm/mysql-core';
import { services } from './services.js';

export const serviceInclusions = mysqlTable(
  'service_inclusions',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    serviceId: bigint('service_id', { unsigned: true, mode: 'number' }).notNull(),
    description: varchar('description', { length: 255 }).notNull(),
    sortOrder: smallint('sort_order', { unsigned: true }).notNull().default(0),
  },
  (t) => [
    index('idx_service_inclusions_order').on(t.serviceId, t.sortOrder),
    uniqueIndex('uq_service_inclusions').on(t.serviceId, t.description),
    foreignKey({
      name: 'fk_service_inclusions_service',
      columns: [t.serviceId],
      foreignColumns: [services.id],
    })
      .onDelete('cascade')
      .onUpdate('no action'),
  ]
);
