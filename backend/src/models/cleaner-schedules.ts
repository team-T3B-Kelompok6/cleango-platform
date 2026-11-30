import { sql } from 'drizzle-orm';
import {
  mysqlTable,
  bigint,
  date,
  time,
  timestamp,
  mysqlEnum,
  index,
  uniqueIndex,
  foreignKey,
  check,
} from 'drizzle-orm/mysql-core';
import { bookings } from './bookings.js';
import { cleaners } from './cleaners.js';

export const cleanerSchedules = mysqlTable(
  'cleaner_schedules',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    cleanerId: bigint('cleaner_id', { unsigned: true, mode: 'number' }).notNull(),
    bookingId: bigint('booking_id', { unsigned: true, mode: 'number' }).notNull(),
    scheduleDate: date('schedule_date', { mode: 'date' }).notNull(),
    startTime: time('start_time').notNull(),
    endTime: time('end_time').notNull(),
    status: mysqlEnum('status', ['scheduled', 'in_progress', 'completed', 'cancelled'])
      .notNull()
      .default('scheduled'),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' })
      .notNull()
      .defaultNow()
      .onUpdateNow(),
  },
  (t) => [
    index('idx_cleaner_schedules_slot').on(
      t.cleanerId,
      t.scheduleDate,
      t.startTime,
      t.endTime
    ),
    uniqueIndex('uq_cleaner_schedules_booking').on(t.bookingId),
    foreignKey({
      name: 'fk_cleaner_schedules_booking',
      columns: [t.bookingId],
      foreignColumns: [bookings.id],
    })
      .onDelete('cascade')
      .onUpdate('no action'),
    foreignKey({
      name: 'fk_cleaner_schedules_cleaner',
      columns: [t.cleanerId],
      foreignColumns: [cleaners.id],
    })
      .onDelete('no action')
      .onUpdate('no action'),
    check('chk_cleaner_schedules_time', sql`(\`end_time\` > \`start_time\`)`),
  ]
);
