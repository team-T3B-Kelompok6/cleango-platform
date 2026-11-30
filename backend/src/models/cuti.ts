import { sql } from 'drizzle-orm';
import {
  mysqlTable,
  bigint,
  varchar,
  boolean,
  date,
  timestamp,
  index,
  foreignKey,
  check,
} from 'drizzle-orm/mysql-core';
import { cleaners } from './cleaners.js';

export const cutis = mysqlTable(
  'cutis',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    cleanerId: bigint('cleaner_id', { unsigned: true, mode: 'number' }).notNull(),
    startDate: date('start_date', { mode: 'date' }).notNull(),
    endDate: date('end_date', { mode: 'date' }).notNull(),
    isDaily: boolean('is_daily').notNull().default(false),
    status: varchar('status', { length: 40 }).notNull().default('Cuti'),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' })
      .notNull()
      .defaultNow()
      .onUpdateNow(),
  },
  (t) => [
    index('idx_cutis_slot').on(t.cleanerId, t.startDate, t.endDate),
    foreignKey({
      name: 'fk_cutis_cleaner',
      columns: [t.cleanerId],
      foreignColumns: [cleaners.id],
    })
      .onDelete('cascade')
      .onUpdate('no action'),
    check('chk_cutis_dates', sql`(\`end_date\` >= \`start_date\`)`),
  ]
);