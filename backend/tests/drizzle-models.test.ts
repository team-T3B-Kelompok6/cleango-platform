import { readFileSync } from 'node:fs';
import { getTableName } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { getTableConfig, MySqlDialect } from 'drizzle-orm/mysql-core';
import type { AnyMySqlTable } from 'drizzle-orm/mysql-core';
import { users } from '../src/models/users.js';
import { promos } from '../src/models/promos.js';
import { serviceCategories } from '../src/models/service-categories.js';
import { addresses } from '../src/models/addresses.js';
import { services } from '../src/models/services.js';
import { bookings } from '../src/models/bookings.js';
import { notifications } from '../src/models/notifications.js';
import { faqs } from '../src/models/faqs.js';
import { banners } from '../src/models/banners.js';
import { serviceInclusions } from '../src/models/service-inclusions.js';
import { cleaners } from '../src/models/cleaners.js';
import { adminAuditLogs } from '../src/models/admin-audit-logs.js';
import { adminNotificationReceipts } from '../src/models/admin-notification-receipts.js';
import { bookingStatusHistory } from '../src/models/booking-status-history.js';
import { bookingRiskAlerts } from '../src/models/booking-risk-alerts.js';
import { staffShifts } from '../src/models/staff-shifts.js';
import { cleanerSchedules } from '../src/models/cleaner-schedules.js';
import { cleanerAssignments } from '../src/models/cleaner-assignments.js';
import { cleanerEventKeys } from '../src/models/cleaner-event-keys.js';
import { cleanerTaskStages } from '../src/models/cleaner-task-stages.js';
import { cleanerTaskPhotos } from '../src/models/cleaner-task-photos.js';
import { cleanerLocations } from '../src/models/cleaner-locations.js';
import { chatbotConversations } from '../src/models/chatbot-conversations.js';
import { chatbotMessages } from '../src/models/chatbot-messages.js';
import { customerPushDevices } from '../src/models/customer-push-devices.js';
import { promoUsages } from '../src/models/promo-usages.js';
import { payments } from '../src/models/payments.js';
import { reviews } from '../src/models/reviews.js';
import { reviewPhotos } from '../src/models/review-photos.js';
import { paymentSessions } from '../src/models/payment-sessions.js';

interface FixtureColumn {
  TABLE_NAME: string;
  COLUMN_NAME: string;
  ORDINAL_POSITION: number;
  COLUMN_DEFAULT: string | null;
  IS_NULLABLE: 'YES' | 'NO';
  DATA_TYPE: string;
  COLUMN_TYPE: string;
  COLUMN_KEY: string;
  EXTRA: string;
}

interface FixtureIndex {
  TABLE_NAME: string;
  INDEX_NAME: string;
  NON_UNIQUE: number;
  SEQ_IN_INDEX: number;
  COLUMN_NAME: string;
}

interface FixtureForeignKey {
  TABLE_NAME: string;
  CONSTRAINT_NAME: string;
  COLUMN_NAME: string;
  ORDINAL_POSITION: number;
  POSITION_IN_UNIQUE_CONSTRAINT: number | null;
  REFERENCED_TABLE_NAME: string | null;
  REFERENCED_COLUMN_NAME: string | null;
}

interface FixtureReferenceRule {
  TABLE_NAME: string;
  CONSTRAINT_NAME: string;
  UNIQUE_CONSTRAINT_NAME: string | null;
  MATCH_OPTION: string | null;
  UPDATE_RULE: string;
  DELETE_RULE: string;
}

interface Fixture {
  table: string;
  columns: FixtureColumn[];
  indexes: FixtureIndex[];
  foreignKeys: FixtureForeignKey[];
  referenceRules: FixtureReferenceRule[];
}

const dialect = new MySqlDialect();

function loadFixture(name: string): Fixture {
  const path = new URL(`./fixtures/drizzle-schema/${name}.json`, import.meta.url);
  return JSON.parse(readFileSync(path, 'utf8')) as Fixture;
}

function canonType(value: string): string {
  const normalized = value.trim().toLowerCase().replace(/\s+/g, '');
  if (normalized === 'tinyint(1)') return 'boolean';
  return normalized;
}

function isSql(value: unknown): value is { getSQL(): unknown } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { getSQL?: unknown }).getSQL === 'function'
  );
}

function defaultToText(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (isSql(value)) {
    const sqlValue = value as unknown as Parameters<MySqlDialect['sqlToQuery']>[0];
    const query = dialect.sqlToQuery(sqlValue);
    const sql = query.sql.trim();
    const compact = sql.toLowerCase().replace(/\s+/g, '');
    if (
      compact === 'now()' ||
      compact === '(now())' ||
      compact === 'current_timestamp' ||
      compact === 'current_timestamp()' ||
      compact === '(current_timestamp())'
    ) {
      return 'CURRENT_TIMESTAMP';
    }
    return sql;
  }
  return String(value);
}

function isAutoIncrement(column: unknown): boolean {
  return (column as { autoIncrement?: boolean }).autoIncrement === true;
}

function hasOnUpdateNow(column: unknown): boolean {
  return (column as { hasOnUpdateNow?: boolean }).hasOnUpdateNow === true;
}

function canonRule(value: string | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

function loadRemainingFixture(name: string): Fixture {
  return loadFixture(name);
}

function checkTable(table: AnyMySqlTable, fixture: Fixture): void {
  const config = getTableConfig(table);
  const ordered = [...fixture.columns].sort((a, b) => a.ORDINAL_POSITION - b.ORDINAL_POSITION);
  const byName = new Map(config.columns.map((column) => [column.name, column]));

  expect(config.name).toBe(fixture.table);
  expect(config.columns.map((column) => column.name)).toEqual(ordered.map((column) => column.COLUMN_NAME));
  expect(config.columns).toHaveLength(ordered.length);

  const primaryKeyNames = new Set([
    ...config.columns.filter((column) => column.primary).map((column) => column.name),
    ...config.primaryKeys.flatMap((primaryKey) => primaryKey.columns.map((column) => column.name)),
  ]);

  for (const expected of ordered) {
    const column = byName.get(expected.COLUMN_NAME);
    expect(column, `kolom ${expected.COLUMN_NAME} tabel ${fixture.table}`).toBeDefined();
    if (!column) continue;

    expect(canonType(column.getSQLType()), `${fixture.table}.${expected.COLUMN_NAME} tipe`).toBe(
      canonType(expected.COLUMN_TYPE)
    );
    expect(column.notNull, `${fixture.table}.${expected.COLUMN_NAME} notNull`).toBe(
      expected.IS_NULLABLE === 'NO'
    );
    expect(isAutoIncrement(column), `${fixture.table}.${expected.COLUMN_NAME} autoIncrement`).toBe(
      expected.EXTRA.includes('auto_increment')
    );
    expect(hasOnUpdateNow(column), `${fixture.table}.${expected.COLUMN_NAME} onUpdateNow`).toBe(
      /\bon update\b/i.test(expected.EXTRA)
    );
    expect(defaultToText(column.default), `${fixture.table}.${expected.COLUMN_NAME} default`).toBe(
      expected.COLUMN_DEFAULT
    );
    expect(primaryKeyNames.has(column.name), `${fixture.table}.${expected.COLUMN_NAME} primary`).toBe(
      expected.COLUMN_KEY === 'PRI'
    );
  }

  const expectedPrimary = ordered
    .filter((column) => column.COLUMN_KEY === 'PRI')
    .map((column) => column.COLUMN_NAME)
    .sort();
  expect([...primaryKeyNames].sort()).toEqual(expectedPrimary);

  const expectedIndexes = new Map<string, { unique: boolean; columns: string[] }>();
  for (const row of fixture.indexes) {
    if (row.INDEX_NAME === 'PRIMARY') continue;
    const entry = expectedIndexes.get(row.INDEX_NAME) ?? {
      unique: row.NON_UNIQUE === 0,
      columns: [],
    };
    entry.columns[row.SEQ_IN_INDEX - 1] = row.COLUMN_NAME;
    expectedIndexes.set(row.INDEX_NAME, entry);
  }

  const modelIndexes = new Map<string, { unique: boolean; columns: string[] }>();
  for (const index of config.indexes) {
    modelIndexes.set(index.config.name, {
      unique: index.config.unique === true,
      columns: index.config.columns.map((column) => ('name' in column ? column.name : '')),
    });
  }

  expect([...modelIndexes.keys()].sort()).toEqual([...expectedIndexes.keys()].sort());
  for (const [name, expected] of expectedIndexes) {
    expect(modelIndexes.get(name), `index ${fixture.table}.${name}`).toEqual(expected);
  }

  const expectedForeignKeys = new Map<
    string,
    { sourceColumns: string[]; targetTable: string | null; targetColumns: string[] }
  >();
  const foreignKeyRows = fixture.foreignKeys
    .filter((row) => row.REFERENCED_TABLE_NAME !== null)
    .sort((a, b) => a.ORDINAL_POSITION - b.ORDINAL_POSITION);
  for (const row of foreignKeyRows) {
    const entry = expectedForeignKeys.get(row.CONSTRAINT_NAME) ?? {
      sourceColumns: [],
      targetTable: null,
      targetColumns: [],
    };
    entry.sourceColumns.push(row.COLUMN_NAME);
    entry.targetColumns.push(row.REFERENCED_COLUMN_NAME ?? '');
    entry.targetTable = row.REFERENCED_TABLE_NAME;
    expectedForeignKeys.set(row.CONSTRAINT_NAME, entry);
  }

  const referenceRules = new Map(
    fixture.referenceRules.map((rule) => [
      rule.CONSTRAINT_NAME,
      { update: rule.UPDATE_RULE, delete: rule.DELETE_RULE },
    ])
  );

  const modelForeignKeys = config.foreignKeys.map((foreignKey) => {
    const reference = foreignKey.reference();
    return {
      name: foreignKey.getName(),
      sourceColumns: reference.columns.map((column) => column.name),
      targetTable: getTableName(reference.foreignTable),
      targetColumns: reference.foreignColumns.map((column) => column.name),
      onDelete: foreignKey.onDelete,
      onUpdate: foreignKey.onUpdate,
    };
  });

  expect(modelForeignKeys.map((foreignKey) => foreignKey.name).sort()).toEqual(
    [...expectedForeignKeys.keys()].sort()
  );
  for (const [name, expected] of expectedForeignKeys) {
    const actual = modelForeignKeys.find((foreignKey) => foreignKey.name === name);
    expect(actual, `fk ${fixture.table}.${name}`).toBeDefined();
    if (!actual) continue;
    expect(actual.sourceColumns, `fk ${fixture.table}.${name} source`).toEqual(expected.sourceColumns);
    expect(actual.targetTable, `fk ${fixture.table}.${name} targetTable`).toBe(expected.targetTable);
    expect(actual.targetColumns, `fk ${fixture.table}.${name} target`).toEqual(expected.targetColumns);
    const rule = referenceRules.get(name);
    expect(canonRule(actual.onDelete), `fk ${fixture.table}.${name} onDelete`).toBe(
      canonRule(rule?.delete)
    );
    expect(canonRule(actual.onUpdate), `fk ${fixture.table}.${name} onUpdate`).toBe(
      canonRule(rule?.update)
    );
  }
}

describe('drizzle models against verified schema fixtures', () => {
  it('users', () => {
    checkTable(users, loadFixture('users'));
  });

  it('promos', () => {
    checkTable(promos, loadFixture('promos'));
  });

  it('service_categories', () => {
    checkTable(serviceCategories, loadFixture('service_categories'));
  });

  it('addresses', () => {
    checkTable(addresses, loadFixture('addresses'));
  });

  it('services', () => {
    checkTable(services, loadFixture('services'));
  });

  it('bookings', () => {
    checkTable(bookings, loadFixture('bookings'));
  });

  it('notifications', () => {
    checkTable(notifications, loadFixture('notifications'));
  });

  it('faqs', () => {
    checkTable(faqs, loadRemainingFixture('faqs'));
  });

  it('banners', () => {
    checkTable(banners, loadRemainingFixture('banners'));
  });

  it('service_inclusions', () => {
    checkTable(serviceInclusions, loadRemainingFixture('service_inclusions'));
  });

  it('cleaners', () => {
    checkTable(cleaners, loadRemainingFixture('cleaners'));
  });

  it('admin_audit_logs', () => {
    checkTable(adminAuditLogs, loadRemainingFixture('admin_audit_logs'));
  });

  it('admin_notification_receipts', () => {
    checkTable(adminNotificationReceipts, loadRemainingFixture('admin_notification_receipts'));
  });

  it('booking_status_history', () => {
    checkTable(bookingStatusHistory, loadRemainingFixture('booking_status_history'));
  });

  it('booking_risk_alerts', () => {
    checkTable(bookingRiskAlerts, loadRemainingFixture('booking_risk_alerts'));
  });

  it('staff_shifts', () => {
    checkTable(staffShifts, loadRemainingFixture('staff_shifts'));
  });

  it('cleaner_schedules', () => {
    checkTable(cleanerSchedules, loadRemainingFixture('cleaner_schedules'));
  });

  it('cleaner_assignments', () => {
    const baseline = loadRemainingFixture('cleaner_assignments');
    const migration = readFileSync(new URL('../scripts/apply-database.mjs', import.meta.url), 'utf8');
    expect(migration).toContain('MODIFY COLUMN assigned_by BIGINT UNSIGNED NULL');
    checkTable(cleanerAssignments, {
      ...baseline,
      columns: baseline.columns.map((column) =>
        column.COLUMN_NAME === 'assigned_by' ? { ...column, IS_NULLABLE: 'YES' } : column,
      ),
    });
  });

  it('cleaner_event_keys', () => {
    checkTable(cleanerEventKeys, loadRemainingFixture('cleaner_event_keys'));
  });

  it('cleaner_task_stages', () => {
    checkTable(cleanerTaskStages, loadRemainingFixture('cleaner_task_stages'));
  });

  it('cleaner_task_photos', () => {
    checkTable(cleanerTaskPhotos, loadRemainingFixture('cleaner_task_photos'));
  });

  it('cleaner_locations', () => {
    checkTable(cleanerLocations, loadRemainingFixture('cleaner_locations'));
  });

  it('chatbot_conversations', () => {
    checkTable(chatbotConversations, loadRemainingFixture('chatbot_conversations'));
  });

  it('chatbot_messages', () => {
    checkTable(chatbotMessages, loadRemainingFixture('chatbot_messages'));
  });

  it('customer_push_devices', () => {
    checkTable(customerPushDevices, loadRemainingFixture('customer_push_devices'));
  });

  it('promo_usages', () => {
    checkTable(promoUsages, loadRemainingFixture('promo_usages'));
  });

  it('payments', () => {
    checkTable(payments, loadRemainingFixture('payments'));
  });

  it('reviews', () => {
    checkTable(reviews, loadRemainingFixture('reviews'));
  });

  it('review_photos', () => {
    checkTable(reviewPhotos, loadRemainingFixture('review_photos'));
  });

  it('payment_sessions', () => {
    checkTable(paymentSessions, loadRemainingFixture('payment_sessions'));
  });
});
