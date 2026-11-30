import { and, asc, desc, eq, gt, inArray, lt, ne, or, sql } from 'drizzle-orm';
import type { database } from '../config/database.js';
import { adminAuditLogs } from '../models/admin-audit-logs.js';
import { cleaners } from '../models/cleaners.js';
import { staffShifts } from '../models/staff-shifts.js';
import type {
  Schedule,
  ScheduleAuditEntry,
  ScheduleRow,
  ScheduleShiftInsert,
  ScheduleShiftUpdate,
  ScheduleStateRow,
} from '../types/schedule.js';

// Executor DB/TX punya bentuk select/insert/update/delete yang sama.
type ScheduleDb = typeof database;
export type ScheduleExecutor = Pick<ScheduleDb, 'select' | 'insert' | 'update' | 'delete'>;

// Proyeksi publik persis SELECT lama, id tetap number di baris.
const SCHEDULE_COLUMNS = {
  id: staffShifts.id,
  cleanerId: staffShifts.cleanerId,
  staffName: cleaners.name,
  scheduleDate: staffShifts.scheduleDate,
  startTime: staffShifts.startTime,
  endTime: staffShifts.endTime,
  status: staffShifts.status,
  isDaily: staffShifts.isDaily,
} as const;

const visibleShiftOwner = or(eq(cleaners.isActive, false), ne(cleaners.status, 'offline'));
const schedulableCleaner = and(eq(cleaners.isActive, true), inArray(cleaners.status, ['available', 'busy']));

const SHIFT_STATE_COLUMNS = {
  cleanerId: staffShifts.cleanerId,
  scheduleDate: staffShifts.scheduleDate,
  startTime: staffShifts.startTime,
  endTime: staffShifts.endTime,
  status: staffShifts.status,
  isDaily: staffShifts.isDaily,
} as const;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

// Format sama dengan legacy: HH.MM–HH.MM WIB (en dash).
function formatTimeRange(start: string, end: string): string {
  const [sh = 0, sm = 0] = start.slice(0, 5).split(':').map(Number);
  const [eh = 0, em = 0] = end.slice(0, 5).split(':').map(Number);
  return `${pad(sh)}.${pad(sm)}–${pad(eh)}.${pad(em)} WIB`;
}

function mapSchedule(row: ScheduleRow): Schedule {
  return {
    id: String(row.id),
    date: row.scheduleDate.toISOString().slice(0, 10),
    time: formatTimeRange(row.startTime, row.endTime),
    staff: row.staffName,
    status: row.status,
    isDaily: row.isDaily,
  };
}

// Bentuk audit disalin dari modules/audit/audit.model.ts untuk entity schedules.
// Domain audit milik pekerja lain tidak diubah; repository jadwal menulis di sini.
const SCHEDULE_AUDIT_FIELDS = new Set([
  'date', 'time', 'area', 'staff', 'status', 'resource', 'name', 'address',
  'phone', 'email', 'service', 'customer', 'notes', 'active', 'updatedAt',
]);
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

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return Object.fromEntries(Object.entries(value));
}

function objectValue(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return null;
    }
  }
  return asRecord(value);
}

export function createScheduleRepository(executor: ScheduleExecutor) {
  return {
    async listSchedules(): Promise<Schedule[]> {
      const rows = await executor
        .select(SCHEDULE_COLUMNS)
        .from(staffShifts)
        .innerJoin(cleaners, eq(staffShifts.cleanerId, cleaners.id))
        .where(visibleShiftOwner)
        .orderBy(desc(staffShifts.scheduleDate), asc(staffShifts.startTime), desc(staffShifts.id));
      return rows.map(mapSchedule);
    },

    async findSchedule(id: number): Promise<Schedule | null> {
      const rows = await executor
        .select(SCHEDULE_COLUMNS)
        .from(staffShifts)
        .innerJoin(cleaners, eq(staffShifts.cleanerId, cleaners.id))
        .where(and(eq(staffShifts.id, id), visibleShiftOwner))
        .limit(1);
      return rows[0] ? mapSchedule(rows[0]) : null;
    },

    // Lookup staff untuk insert: legacy memegang FOR UPDATE.
    async findCleanerByNameForUpdate(name: string): Promise<{ id: number } | null> {
      const rows = await executor
        .select({ id: cleaners.id })
        .from(cleaners)
        .where(and(eq(cleaners.name, name), schedulableCleaner))
        .limit(1)
        .for('update');
      return rows[0] ?? null;
    },

    // Lookup staff saat update: legacy tanpa FOR UPDATE.
    async findCleanerByName(name: string): Promise<{ id: number } | null> {
      const rows = await executor
        .select({ id: cleaners.id })
        .from(cleaners)
        .where(and(eq(cleaners.name, name), visibleShiftOwner))
        .limit(1);
      return rows[0] ?? null;
    },

    async lockCleaner(cleanerId: number, requireVisible = false): Promise<{ id: number } | null> {
      const rows = await executor
        .select({ id: cleaners.id })
        .from(cleaners)
        .where(and(eq(cleaners.id, cleanerId), requireVisible ? visibleShiftOwner : undefined))
        .for('update');
      return rows[0] ?? null;
    },

    async findShiftState(id: number): Promise<ScheduleStateRow | null> {
      const rows = await executor
        .select(SHIFT_STATE_COLUMNS)
        .from(staffShifts)
        .where(eq(staffShifts.id, id))
        .limit(1);
      return rows[0] ?? null;
    },

    async lockShiftState(id: number): Promise<ScheduleStateRow | null> {
      const rows = await executor
        .select(SHIFT_STATE_COLUMNS)
        .from(staffShifts)
        .where(eq(staffShifts.id, id))
        .for('update');
      return rows[0] ?? null;
    },

    // Admin may assign an order whose start is exactly at the end of a shift.
    async hasCoveringStart(
      cleanerId: number,
      date: string,
      start: string,
      lock = false,
      includeShiftEnd = true,
    ): Promise<boolean> {
      const query = executor
        .select({ id: staffShifts.id })
        .from(staffShifts)
        .where(
          and(
            eq(staffShifts.cleanerId, cleanerId),
            sql`TIME_TO_SEC(${staffShifts.startTime}) <= TIME_TO_SEC(${start})`,
            includeShiftEnd
              ? sql`TIME_TO_SEC(${staffShifts.endTime}) >= TIME_TO_SEC(${start})`
              : sql`TIME_TO_SEC(${staffShifts.endTime}) > TIME_TO_SEC(${start})`,
            or(eq(staffShifts.isDaily, true), sql`${staffShifts.scheduleDate} = ${date}`),
            ne(staffShifts.status, 'Nonaktif'),
          ),
        )
        .limit(1);
      const rows = await (lock ? query.for('update') : query);
      return rows.length > 0;
    },

// Kondisi bentrok: jika shift harian (isDaily=true), abaikan filter tanggal;
    // jika tidak, cek rentang waktu pada tanggal yang sama.
    async findOverlap(
      cleanerId: number,
      date: string,
      start: string,
      end: string,
      excludeId?: number,
      isDaily = false,
    ): Promise<boolean> {
      const dateCondition = isDaily
        ? sql`1=1`
        : sql`${staffShifts.scheduleDate} = ${date}`;
      const conditions = [
        eq(staffShifts.cleanerId, cleanerId),
        dateCondition,
        lt(staffShifts.startTime, end),
        gt(staffShifts.endTime, start),
        ne(staffShifts.status, 'Nonaktif'),
      ];
      if (excludeId !== undefined) conditions.push(ne(staffShifts.id, excludeId));
      const rows = await executor
        .select({ id: staffShifts.id })
        .from(staffShifts)
        .where(and(...conditions))
        .limit(1)
        .for('update');
      return rows.length > 0;
    },

    async insertShift(input: ScheduleShiftInsert): Promise<number> {
      const [result] = await executor.insert(staffShifts).values({
        cleanerId: input.cleanerId,
        scheduleDate: sql`${input.date}`,
        startTime: input.start,
        endTime: input.end,
        status: input.status,
        isDaily: input.isDaily ?? false,
      });
      return Number(result.insertId);
    },

    async updateShift(id: number, fields: ScheduleShiftUpdate): Promise<void> {
      await executor
        .update(staffShifts)
        .set({
          ...(fields.date !== undefined ? { scheduleDate: sql`${fields.date}` } : {}),
          ...(fields.start !== undefined ? { startTime: fields.start } : {}),
          ...(fields.end !== undefined ? { endTime: fields.end } : {}),
          ...(fields.cleanerId !== undefined ? { cleanerId: fields.cleanerId } : {}),
          ...(fields.status !== undefined ? { status: fields.status } : {}),
          ...(fields.isDaily !== undefined ? { isDaily: fields.isDaily } : {}),
        })
        .where(eq(staffShifts.id, id));
    },

    async deleteShift(id: number): Promise<void> {
      await executor.delete(staffShifts).where(eq(staffShifts.id, id));
    },

    async writeAudit(entry: ScheduleAuditEntry): Promise<number> {
      const [result] = await executor.insert(adminAuditLogs).values({
        adminId: entry.adminId,
        action: entry.action,
        entityType: 'schedules',
        entityId: entry.entityId,
        oldValues: snapshot(entry.before ?? null, 0, SCHEDULE_AUDIT_FIELDS),
        newValues: {
          ...(objectValue(snapshot(entry.after ?? null, 0, SCHEDULE_AUDIT_FIELDS)) ?? {}),
          summary: entry.summary.slice(0, 300),
        },
        ipAddress: null,
      });
      return Number(result.insertId);
    },
  };
}
