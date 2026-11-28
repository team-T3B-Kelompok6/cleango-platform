import { sql } from 'drizzle-orm';
import {
  mysqlTable,
  bigint,
  varchar,
  boolean,
  date,
  time,
  timestamp,
  index,
  foreignKey,
  check,
} from 'drizzle-orm/mysql-core';
import { cleaners } from './cleaners.js';

export const staffShifts = mysqlTable(
  'staff_shifts',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    cleanerId: bigint('cleaner_id', { unsigned: true, mode: 'number' }).notNull(),
    scheduleDate: date('schedule_date', { mode: 'date' }).notNull(),
    startTime: time('start_time').notNull(),
    endTime: time('end_time').notNull(),
    isDaily: boolean('is_daily').notNull().default(false),
    status: varchar('status', { length: 40 }).notNull().default('Terjadwal'),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' })
      .notNull()
      .defaultNow()
      .onUpdateNow(),
  },
  (t) => [
    index('idx_staff_shifts_slot').on(t.cleanerId, t.scheduleDate, t.startTime),
    foreignKey({
      name: 'fk_staff_shifts_cleaner',
      columns: [t.cleanerId],
      foreignColumns: [cleaners.id],
    })
      .onDelete('cascade')
      .onUpdate('no action'),
    check('chk_staff_shifts_time', sql`(\`end_time\` > \`start_time\`)`),
  ]
);
