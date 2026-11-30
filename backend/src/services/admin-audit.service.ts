import type {
  AuditAction,
  AuditEntry,
  AuditExecutor,
  AuditListFilter,
  AuditListResult,
  AuditQuery,
  AuditRecordRow,
  AuditWrite,
} from '../types/admin-audit.js';
import { createAdminAuditRepository } from '../repositories/admin-audit.repository.js';

const PAGE_SIZE = 8;
const ACTIONS = new Set<string>(['create', 'update', 'delete', 'assign', 'login', 'logout']);
const SECRET = /password|passwd|token|secret|authorization|cookie|credential|api[_-]?key/i;
const SCHEDULE_FIELDS = new Set([
  'date', 'time', 'area', 'staff', 'status', 'resource', 'name', 'address',
  'phone', 'email', 'service', 'customer', 'notes', 'active', 'updatedAt',
]);

export type AdminAuditRepository = ReturnType<typeof createAdminAuditRepository>;

// The filter starts and ends at Jakarta midnight.
function day(value: string | undefined, end: boolean): number | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parts = value.split('-');
  const yearText = parts[0];
  const monthText = parts[1];
  const dateText = parts[2];
  if (yearText === undefined || monthText === undefined || dateText === undefined) return null;
  const year = Number(yearText);
  const month = Number(monthText);
  const date = Number(dateText);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(date)) return null;
  const start = new Date(Date.UTC(year, month - 1, date, -7));
  if (Number.isNaN(start.getTime())) return null;
  const wib = new Date(start.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
  if (wib !== value) return null;
  const stamp = end ? new Date(start.getTime() + 86_400_000) : start;
  return stamp.getTime() / 1000;
}

function snapshot(value: unknown, depth = 0, allow?: ReadonlySet<string>): unknown {
  if (typeof value === 'string') return value.slice(0, 3000);
  if (typeof value === 'number' || typeof value === 'boolean' || value == null) return value;
  if (depth > 6 || typeof value !== 'object') return null;
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => snapshot(item, depth + 1));
  const entries = Object.entries(value).filter(([key]) => !SECRET.test(key) && (depth > 0 || !allow || allow.has(key)));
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

function visible(value: unknown, entityType: unknown): Record<string, unknown> | null {
  const raw = objectValue(value);
  if (!raw) return null;
  return asRecord(entityType === 'schedules' ? snapshot(raw, 0, SCHEDULE_FIELDS) : snapshot(raw));
}

function toEntry(row: AuditRecordRow): AuditEntry {
  const rawAfter = objectValue(row.newValues);
  const summary = typeof rawAfter?.summary === 'string' ? rawAfter.summary : String(row.action);
  if (rawAfter) {
    delete rawAfter.summary;
    delete rawAfter._auditClock;
  }
  return {
    id: String(row.id),
    admin: { id: String(row.adminId ?? ''), name: String(row.adminName ?? 'Admin') },
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId == null ? null : String(row.entityId),
    summary,
    createdAt: new Date(row.createdAt).toISOString(),
    before: visible(row.oldValues, row.entityType),
    after: visible(rawAfter, row.entityType),
  };
}

export function createAdminAuditService(repository: AdminAuditRepository) {
  return {
    async writeAudit(entry: AuditWrite): Promise<number> {
      if (!ACTIONS.has(entry.action)) throw new Error('Aksi audit tidak dikenal');
      const entityType = entry.entityType.slice(0, 80);
      const before = entityType === 'schedules'
        ? snapshot(entry.before ?? null, 0, SCHEDULE_FIELDS)
        : snapshot(entry.before ?? null);
      const afterSnapshot = entityType === 'schedules'
        ? snapshot(entry.after ?? null, 0, SCHEDULE_FIELDS)
        : snapshot(entry.after ?? null);
      return repository.insertAudit({
        adminId: entry.adminId,
        action: entry.action,
        entityType,
        entityId: entry.entityId,
        oldValues: before,
        newValues: {
          ...(objectValue(afterSnapshot) ?? {}),
          summary: entry.summary.slice(0, 300),
        },
        ipAddress: entry.ipAddress?.slice(0, 45) ?? null,
      });
    },

    async listAudit(query: AuditQuery): Promise<AuditListResult> {
      const page = Number.isSafeInteger(query.page) && (query.page ?? 0) > 0 ? Number(query.page) : 1;
      const filter: AuditListFilter = {
        limit: PAGE_SIZE,
        offset: (page - 1) * PAGE_SIZE,
      };
      if (query.adminId && /^\d+$/.test(query.adminId)) filter.adminId = Number(query.adminId);
      if (query.action && ACTIONS.has(query.action)) filter.action = query.action as AuditAction;
      const from = day(query.from, false);
      const to = day(query.to, true);
      if (from !== null) filter.from = from;
      if (to !== null) filter.to = to;
      if (query.q) filter.q = query.q.slice(0, 150);

      const { rows, total, admins } = await repository.listAudit(filter);
      return {
        data: rows.map(toEntry),
        admins: admins.map((admin) => ({ id: String(admin.id), name: String(admin.name) })),
        meta: { total, page, pageSize: PAGE_SIZE },
      };
    },
  };
}

// Executor diterima service agar write audit dapat ikut transaksi pemanggil.
export function adminAuditServiceFor(executor: AuditExecutor) {
  return createAdminAuditService(createAdminAuditRepository(executor));
}
