import { sql } from 'drizzle-orm';
import {
  mysqlTable,
  bigint,
  varchar,
  text,
  mysqlEnum,
  boolean,
  decimal,
  timestamp,
  index,
  uniqueIndex,
  foreignKey,
  check,
} from 'drizzle-orm/mysql-core';

export const cleaners = mysqlTable(
  'cleaners',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    name: varchar('name', { length: 120 }).notNull(),
    phone: varchar('phone', { length: 30 }).notNull(),
    area: varchar('area', { length: 120 }).notNull().default('Malang'),
    photoUrl: varchar('photo_url', { length: 500 }),
    skills: text('skills'),
    trainerId: bigint('trainer_id', { unsigned: true, mode: 'number' }),
    status: mysqlEnum('status', ['available', 'busy', 'offline'])
      .notNull()
      .default('offline'),
    averageRating: decimal('average_rating', { precision: 3, scale: 2 })
      .notNull()
      .default('0.00'),
    isActive: boolean('is_active').notNull().default(sql`1`),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' })
      .notNull()
      .defaultNow()
      .onUpdateNow(),
  },
  (t) => [
    index('idx_cleaners_status_active').on(t.status, t.isActive),
    index('idx_cleaners_trainer').on(t.trainerId),
    uniqueIndex('uq_cleaners_phone').on(t.phone),
    foreignKey({
      name: 'fk_cleaners_trainer',
      columns: [t.trainerId],
      foreignColumns: [t.id],
    })
      .onDelete('set null')
      .onUpdate('no action'),
    check('chk_cleaners_rating', sql`(\`average_rating\` between 0 and 5)`),
  ]
);
