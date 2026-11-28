import { and, asc, count, desc, eq, like, or, sql } from 'drizzle-orm';
import { adminAuditLogs } from '../models/admin-audit-logs.js';
import { users } from '../models/users.js';
import type {
  AuditAdminRow,
  AuditExecutor,
  AuditInsertValues,
  AuditListFilter,
  AuditRecordRow,
} from '../types/admin-audit.js';

// Legacy login wrote UTC wall time to a TIMESTAMP using the MySQL session zone.
const auditEpoch = sql`CASE
  WHEN ${adminAuditLogs.entityType} = 'auth' AND ${adminAuditLogs.action} = 'login'
    AND JSON_EXTRACT(${adminAuditLogs.newValues}, '$._auditClock') IS NULL
  THEN TIMESTAMPDIFF(SECOND, '1970-01-01 00:00:00', ${adminAuditLogs.createdAt})
  ELSE UNIX_TIMESTAMP(${adminAuditLogs.createdAt})
END`;

// Proyeksi publik: join users nullable, admin_name untuk DTO.
const AUDIT_COLUMNS = {
  id: adminAuditLogs.id,
  adminId: adminAuditLogs.adminId,
  adminName: users.name,
  action: adminAuditLogs.action,
  entityType: adminAuditLogs.entityType,
  entityId: adminAuditLogs.entityId,
  oldValues: adminAuditLogs.oldValues,
  newValues: adminAuditLogs.newValues,
  createdAt: sql`(${auditEpoch}) * 1000`.mapWith(
    (milliseconds: number | string) => new Date(Number(milliseconds)),
  ),
} as const;

const ADMIN_JOIN = eq(users.id, adminAuditLogs.adminId);

export function createAdminAuditRepository(executor: AuditExecutor) {
  return {
    async insertAudit(values: AuditInsertValues): Promise<number> {
      const [result] = await executor.insert(adminAuditLogs).values({
        adminId: values.adminId,
        action: values.action,
        entityType: values.entityType,
        entityId: values.entityId,
        // Legacy selalu JSON.stringify(before ?? null): before kosong -> JSON null,
        // bukan SQL NULL. Bind string 'null' di-CAST ke JSON agar JSON_TYPE = 'NULL'.
        oldValues: values.oldValues === null ? sql`CAST(${'null'} AS JSON)` : values.oldValues,
        newValues: { ...values.newValues, _auditClock: 'timestamp' },
        ipAddress: values.ipAddress,
      });
      return Number(result.insertId);
    },

    async listAudit(filter: AuditListFilter): Promise<{
      rows: AuditRecordRow[];
      total: number;
      admins: AuditAdminRow[];
    }> {
      const conditions = [];
      if (filter.adminId !== undefined) {
        conditions.push(eq(adminAuditLogs.adminId, filter.adminId));
      }
      if (filter.action !== undefined) {
        conditions.push(eq(adminAuditLogs.action, filter.action));
      }
      if (filter.from !== undefined) {
        conditions.push(sql`(${auditEpoch}) >= ${filter.from}`);
      }
      if (filter.to !== undefined) {
        conditions.push(sql`(${auditEpoch}) < ${filter.to}`);
      }
      if (filter.q !== undefined) {
        const term = `%${filter.q}%`;
        conditions.push(
          or(
            sql`JSON_UNQUOTE(JSON_EXTRACT(${adminAuditLogs.newValues}, '$.summary')) LIKE ${term}`,
            sql`CAST(${adminAuditLogs.entityId} AS CHAR) LIKE ${term}`,
            like(users.name, term),
            like(adminAuditLogs.entityType, term),
          ),
        );
      }
      const where = conditions.length ? and(...conditions) : undefined;

      const countRows = await executor
        .select({ total: count() })
        .from(adminAuditLogs)
        .leftJoin(users, ADMIN_JOIN)
        .where(where);
      const rows = await executor
        .select(AUDIT_COLUMNS)
        .from(adminAuditLogs)
        .leftJoin(users, ADMIN_JOIN)
        .where(where)
        .orderBy(desc(auditEpoch), desc(adminAuditLogs.id))
        .limit(filter.limit)
        .offset(filter.offset);
      const admins = await executor
        .selectDistinct({ id: users.id, name: users.name })
        .from(adminAuditLogs)
        .innerJoin(users, ADMIN_JOIN)
        .orderBy(asc(users.name));

      return {
        rows: rows as AuditRecordRow[],
        total: Number(countRows[0]?.total ?? 0),
        admins: admins as AuditAdminRow[],
      };
    },
  };
}
