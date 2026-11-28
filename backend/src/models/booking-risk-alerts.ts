import { sql } from 'drizzle-orm';
import {
  mysqlTable,
  bigint,
  varchar,
  mysqlEnum,
  datetime,
  index,
  foreignKey,
} from 'drizzle-orm/mysql-core';
import { bookings } from './bookings.js';
import { users } from './users.js';

export const bookingRiskAlerts = mysqlTable(
  'booking_risk_alerts',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    bookingId: bigint('booking_id', { unsigned: true, mode: 'number' }).notNull(),
    riskType: mysqlEnum('risk_type', [
      'late_departure',
      'late_arrival',
      'location_inactive',
      'no_show',
    ]).notNull(),
    severity: mysqlEnum('severity', ['low', 'medium', 'high'])
      .notNull()
      .default('medium'),
    message: varchar('message', { length: 255 }).notNull(),
    status: mysqlEnum('status', ['open', 'acknowledged', 'resolved'])
      .notNull()
      .default('open'),
    detectedAt: datetime('detected_at', { mode: 'date' })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    acknowledgedBy: bigint('acknowledged_by', { unsigned: true, mode: 'number' }),
    acknowledgedAt: datetime('acknowledged_at', { mode: 'date' }),
    resolvedAt: datetime('resolved_at', { mode: 'date' }),
  },
  (t) => [
    index('fk_risk_alerts_admin').on(t.acknowledgedBy),
    index('idx_risk_alerts_booking').on(t.bookingId, t.detectedAt),
    index('idx_risk_alerts_status').on(t.status, t.severity, t.detectedAt),
    foreignKey({
      name: 'fk_risk_alerts_admin',
      columns: [t.acknowledgedBy],
      foreignColumns: [users.id],
    })
      .onDelete('set null')
      .onUpdate('no action'),
    foreignKey({
      name: 'fk_risk_alerts_booking',
      columns: [t.bookingId],
      foreignColumns: [bookings.id],
    })
      .onDelete('cascade')
      .onUpdate('no action'),
  ]
);
