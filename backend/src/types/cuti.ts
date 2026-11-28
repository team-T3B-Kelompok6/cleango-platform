export interface Cuti {
  id: string;
  staff: string;
  startDate: string;
  endDate: string;
  status: string;
}

export interface CutiInput {
  staff: string;
  startDate: string;
  endDate: string;
  status?: string;
}

export interface CutiUpdate {
  staff?: string;
  startDate?: string;
  endDate?: string;
  status?: string;
}

export interface CutiRow {
  id: number;
  cleanerId: number;
  staffName: string;
  startDate: Date;
  endDate: Date;
  status: string;
}

export interface CutiStateRow {
  cleanerId: number;
  startDate: Date;
  endDate: Date;
  status: string;
}

export interface CutiInsert {
  cleanerId: number;
  startDate: string;
  endDate: string;
  status: string;
}

export interface CutiFields {
  cleanerId?: number;
  startDate?: string;
  endDate?: string;
  status?: string;
}

export type CutiAuditAction = 'create' | 'update' | 'delete';

export interface CutiAuditEntry {
  adminId: number | null;
  action: CutiAuditAction;
  entityId: number;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  summary: string;
}
