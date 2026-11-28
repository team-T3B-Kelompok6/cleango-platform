import { and, asc, desc, eq, gte, lte, ne, sql } from 'drizzle-orm';
import type { database } from '../config/database.js';
import { adminAuditLogs } from '../models/admin-audit-logs.js';
import { cleaners } from '../models/cleaners.js';
import { cutis } from '../models/cuti.js';
import type {
  Cuti,
  CutiAuditEntry,
  CutiFields,
  CutiInsert,
  CutiRow,
  CutiStateRow,
} from '../types/cuti.js';

type CutiDb = typeof database;
export type CutiExecutor = Pick<CutiDb, 'select' | 'insert' | 'update' | 'delete'>;

const CUTI_COLUMNS = {
  id: cutis.id,
  cleanerId: cutis.cleanerId,
  staffName: cleaners.name,
  startDate: cutis.startDate,
  endDate: cutis.endDate,
  status: cutis.status,
} as const;

const CUTI_STATE_COLUMNS = {
  cleanerId: cutis.cleanerId,
  startDate: cutis.startDate,
  endDate: cutis.endDate,
  status: cutis.status,
} as const;

function dateText(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function mapCuti(row: CutiRow): Cuti {
  return {
    id: String(row.id),
    staff: row.staffName,
    startDate: dateText(row.startDate),
    endDate: dateText(row.endDate),
    status: row.status,
  };
}

const CUTI_AUDIT_FIELDS = new Set(['staff', 'startDate', 'endDate', 'status']);
const AUDIT_SECRET = /password|passwd|token|secret|authorization|cookie|credential|api[_-]?key/i;

function snapshot(value: unknown, depth = 0, allow?: ReadonlySet<string>): unknown {
  if (typeof value === 'string') return value.slice(0, 3000);
  if (typeof value === 'number' || typeof value === 'boolean' || value == null) return value;
  if (depth > 6 || typeof value !== 'object') return null;
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => snapshot(item, depth + 1));
  const entries = Object.entries(value).filter(
    ([key]) => !AUDIT_SECRET.test(key) && (depth > 0 || !allow || allow.has(key)),
  );
  return Object.fromEntries(entries.slice(0, 100).map(([key, entry]) => [key, snapshot(entry, depth + 1)]));
}

function objectValue(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return null;
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null;
}

export function createCutiRepository(executor: CutiExecutor) {
  return {
    async listCutis(): Promise<Cuti[]> {
      const rows = await executor
        .select(CUTI_COLUMNS)
        .from(cutis)
        .innerJoin(cleaners, eq(cutis.cleanerId, cleaners.id))
        .orderBy(desc(cutis.startDate), asc(cutis.id));
      return rows.map(mapCuti);
    },

    async findCuti(id: number): Promise<Cuti | null> {
      const rows = await executor
        .select(CUTI_COLUMNS)
        .from(cutis)
        .innerJoin(cleaners, eq(cutis.cleanerId, cleaners.id))
        .where(eq(cutis.id, id))
        .limit(1);
      return rows[0] ? mapCuti(rows[0]) : null;
    },

    async findCleanerByNameForUpdate(name: string): Promise<{ id: number } | null> {
      const rows = await executor
        .select({ id: cleaners.id })
        .from(cleaners)
        .where(eq(cleaners.name, name))
        .limit(1)
        .for('update');
      return rows[0] ?? null;
    },

    async findCleanerByName(name: string): Promise<{ id: number } | null> {
      const rows = await executor
        .select({ id: cleaners.id })
        .from(cleaners)
        .where(eq(cleaners.name, name))
        .limit(1);
      return rows[0] ?? null;
    },

    async lockCleaner(cleanerId: number): Promise<{ id: number } | null> {
      const rows = await executor
        .select({ id: cleaners.id })
        .from(cleaners)
        .where(eq(cleaners.id, cleanerId))
        .for('update');
      return rows[0] ?? null;
    },

    async findCutiState(id: number): Promise<CutiStateRow | null> {
      const rows = await executor
        .select(CUTI_STATE_COLUMNS)
        .from(cutis)
        .where(eq(cutis.id, id))
        .limit(1);
      return rows[0] ?? null;
    },

    async lockCutiState(id: number): Promise<CutiStateRow | null> {
      const rows = await executor
        .select(CUTI_STATE_COLUMNS)
        .from(cutis)
        .where(eq(cutis.id, id))
        .for('update');
      return rows[0] ?? null;
    },

    async findOverlap(
      cleanerId: number,
      startDate: string,
      endDate: string,
      excludeId?: number,
    ): Promise<boolean> {
      const conditions = [
        eq(cutis.cleanerId, cleanerId),
        lte(cutis.startDate, sql`${endDate}`),
        gte(cutis.endDate, sql`${startDate}`),
        ne(cutis.status, 'Nonaktif'),
      ];
      if (excludeId !== undefined) conditions.push(ne(cutis.id, excludeId));
      const rows = await executor
        .select({ id: cutis.id })
        .from(cutis)
        .where(and(...conditions))
        .limit(1)
        .for('update');
      return rows.length > 0;
    },

    async hasActiveBooking(
      cleanerId: number,
      startDate: string,
      endDate: string,
    ): Promise<boolean> {
      const rows = await executor
        .select({ id: sql<number>`b.id` })
        .from(sql`cleaner_assignments ca`)
        .innerJoin(sql`bookings b`, sql`b.id = ca.booking_id`)
        .where(and(
          sql`ca.cleaner_id = ${cleanerId}`,
          sql`ca.link_status <> 'revoked'`,
          sql`b.scheduled_date BETWEEN ${startDate} AND ${endDate}`,
          sql`b.status NOT IN ('cancelled', 'completed', 'rescheduled')`,
        ))
        .limit(1)
        .for('update');
      return rows.length > 0;
    },

    async cleanerOnLeave(cleanerId: number, date: string): Promise<boolean> {
      const rows = await executor
        .select({ id: cutis.id })
        .from(cutis)
        .where(and(
          eq(cutis.cleanerId, cleanerId),
          lte(cutis.startDate, sql`${date}`),
          gte(cutis.endDate, sql`${date}`),
          ne(cutis.status, 'Nonaktif'),
        ))
        .limit(1)
        .for('update');
      return rows.length > 0;
    },

    async insertCuti(input: CutiInsert): Promise<number> {
      const [result] = await executor.insert(cutis).values({
        cleanerId: input.cleanerId,
        startDate: sql`${input.startDate}`,
        endDate: sql`${input.endDate}`,
        status: input.status,
      });
      return Number(result.insertId);
    },

    async updateCuti(id: number, fields: CutiFields): Promise<void> {
      await executor
        .update(cutis)
        .set({
          ...(fields.cleanerId !== undefined ? { cleanerId: fields.cleanerId } : {}),
          ...(fields.startDate !== undefined ? { startDate: sql`${fields.startDate}` } : {}),
          ...(fields.endDate !== undefined ? { endDate: sql`${fields.endDate}` } : {}),
          ...(fields.status !== undefined ? { status: fields.status } : {}),
        })
        .where(eq(cutis.id, id));
    },

    async deleteCuti(id: number): Promise<void> {
      await executor.delete(cutis).where(eq(cutis.id, id));
    },

    async writeAudit(entry: CutiAuditEntry): Promise<number> {
      const [result] = await executor.insert(adminAuditLogs).values({
        adminId: entry.adminId,
        action: entry.action,
        entityType: 'cutis',
        entityId: entry.entityId,
        oldValues: snapshot(entry.before ?? null, 0, CUTI_AUDIT_FIELDS),
        newValues: {
          ...(objectValue(snapshot(entry.after ?? null, 0, CUTI_AUDIT_FIELDS)) ?? {}),
          summary: entry.summary.slice(0, 300),
        },
        ipAddress: null,
      });
      return Number(result.insertId);
    },
  };
}
