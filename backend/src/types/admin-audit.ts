import type { database } from '../config/database.js';

export type AuditAction = 'create' | 'update' | 'delete' | 'assign' | 'login' | 'logout';

// Executor DB/TX: select/selectDistinct/insert; koneksi dan transaksi tetap milik pemanggil.
export type AuditExecutor = Pick<typeof database, 'select' | 'selectDistinct' | 'insert'>;

export interface AuditQuery {
  q?: string;
  adminId?: string;
  action?: string;
  from?: string;
  to?: string;
  page?: number;
}

export interface AuditWrite {
  adminId: number | null;
  action: string;
  entityType: string;
  entityId: number | null;
  summary: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  ipAddress?: string | null;
}

export interface AuditAdminOption {
  id: string;
  name: string;
}

export interface AuditEntry {
  id: string;
  admin: AuditAdminOption;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
  createdAt: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

export interface AuditListMeta {
  total: number;
  page: number;
  pageSize: number;
}

export interface AuditListResult {
  data: AuditEntry[];
  admins: AuditAdminOption[];
  meta: AuditListMeta;
}

// Record internal repository; service yang memutuskan bentuk DTO publik.
export interface AuditRecordRow {
  id: number;
  adminId: number | null;
  adminName: string | null;
  action: string;
  entityType: string;
  entityId: number | null;
  oldValues: unknown;
  newValues: unknown;
  createdAt: Date;
}

export interface AuditAdminRow {
  id: number;
  name: string;
}

export interface AuditListFilter {
  adminId?: number;
  action?: string;
  from?: number;
  to?: number;
  q?: string;
  limit: number;
  offset: number;
}

export interface AuditInsertValues {
  adminId: number | null;
  action: string;
  entityType: string;
  entityId: number | null;
  oldValues: unknown;
  newValues: Record<string, unknown>;
  ipAddress: string | null;
}
