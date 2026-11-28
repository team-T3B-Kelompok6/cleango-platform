export interface Schedule {
  id: string;
  date: string;
  time: string;
  staff: string;
  status: string;
  isDaily?: boolean;
  address?: string;
  customer?: string;
  service?: string;
}

export interface ScheduleInput {
  date: string;
  time: string;
  staff: string;
  status?: string;
  isDaily?: boolean;
}

export interface ScheduleUpdate {
  date?: string;
  time?: string;
  staff?: string;
  status?: string;
  isDaily?: boolean;
}

export interface ScheduleRow {
  id: number;
  cleanerId: number;
  staffName: string;
  scheduleDate: Date;
  startTime: string;
  endTime: string;
  status: string;
  isDaily: boolean;
}

export interface ScheduleStateRow {
  cleanerId: number;
  scheduleDate: Date;
  startTime: string;
  endTime: string;
  status: string;
  isDaily: boolean;
}

export interface ScheduleShiftInsert {
  cleanerId: number;
  date: string;
  start: string;
  end: string;
  status: string;
  isDaily?: boolean;
}

export interface ScheduleShiftUpdate {
  date?: string;
  start?: string;
  end?: string;
  cleanerId?: number;
  status?: string;
  isDaily?: boolean;
}

export type ScheduleAuditAction = 'create' | 'update' | 'delete';

export interface ScheduleAuditEntry {
  adminId: number | null;
  action: ScheduleAuditAction;
  entityId: number;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  summary: string;
}
