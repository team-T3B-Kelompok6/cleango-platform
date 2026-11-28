// Shim legacy: query, snapshot, dan kebijakan audit kini di repository/service Drizzle.
// Nama dan tanda tangan export dipertahankan untuk pemanggil lama.
import type { Pool, PoolConnection } from 'mysql2/promise';
import { bindExistingDatabase } from '../../db/bind-existing.js';
import { adminAuditServiceFor } from '../../services/admin-audit.service.js';
import type { AuditQuery, AuditWrite } from '../../types/admin-audit.js';

type Sql = Pool | PoolConnection;

export async function writeAudit(db: Sql, entry: AuditWrite): Promise<number> {
  return adminAuditServiceFor(bindExistingDatabase(db)).writeAudit(entry);
}

export async function listAudit(db: Sql, query: AuditQuery) {
  return adminAuditServiceFor(bindExistingDatabase(db)).listAudit(query);
}

export type { AuditQuery, AuditWrite } from '../../types/admin-audit.js';
