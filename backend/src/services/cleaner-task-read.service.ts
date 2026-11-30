import { database } from '../config/database.js';
import {
  CleanerTaskReadRepository,
  type TaskReadRecord,
} from '../repositories/cleaner-task-read.repository.js';
import type { TaskRow, TaskStage } from '../types/cleaner-task-read.js';

const repository = new CleanerTaskReadRepository(database);

function toNumberOrNull(value: string | number | null): number | null {
  return value === null ? null : Number(value);
}

function toTaskRow(record: TaskReadRecord): TaskRow {
  return {
    assignmentId: record.assignmentId,
    bookingId: record.bookingId,
    customerId: record.customerId,
    cleanerId: record.cleanerId,
    linkStatus: record.linkStatus,
    linkExpiresAt: record.linkExpiresAt,
    linkTokenEnc: record.linkTokenEnc,
    departedAt: record.departedAt,
    arrivedAt: record.arrivedAt,
    startedAt: toNumberOrNull(record.startedAt),
    completedAt: record.completedAt,
    updatedAt: record.updatedAt,
    orderStatus: record.orderStatus,
    customerName: record.customerName,
    customerPhone: record.customerPhone,
    address: record.address,
    serviceName: record.serviceName,
    serviceDurationMinutes: record.serviceDurationMinutes,
    staffName: record.staffName,
    orderDate: record.orderDate,
    orderTime: record.orderTime,
    notes: record.notes,
    locationSharingStartedAt: record.locationSharingStartedAt,
    latitude: toNumberOrNull(record.latitude),
    longitude: toNumberOrNull(record.longitude),
    locationUpdatedAt: toNumberOrNull(record.locationUpdatedAt),
    destinationLatitude: toNumberOrNull(record.destinationLatitude),
    destinationLongitude: toNumberOrNull(record.destinationLongitude),
    summary: record.summary,
    reportChecked: toNumberOrNull(record.reportChecked),
  };
}

export async function findAssignmentByTokenHash(
  hash: string,
): Promise<TaskRow | null> {
  const record = await repository.findAssignmentByTokenHash(hash);
  return record ? toTaskRow(record) : null;
}

export async function listActiveAssignments(): Promise<TaskRow[]> {
  const records = await repository.listActiveAssignments();
  return records.map(toTaskRow);
}

export async function findCustomerTask(
  customerId: number,
  bookingId: number | string,
): Promise<TaskRow | null> {
  const record = await repository.findCustomerTask(customerId, bookingId);
  return record ? toTaskRow(record) : null;
}

export function stageOf(row: TaskRow): TaskStage {
  if (row.completedAt) return 'completed';
  if (row.startedAt) return 'working';
  if (row.departedAt || row.orderStatus === 'en_route') return 'en_route';
  return 'assigned';
}
