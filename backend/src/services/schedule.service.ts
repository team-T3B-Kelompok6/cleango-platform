import { database } from '../config/database.js';
import { createDrizzleUnitOfWork } from '../db/uow.js';
import {
  createScheduleRepository,
  type ScheduleExecutor,
} from '../repositories/schedule.repository.js';
import type {
  Schedule,
  ScheduleInput,
  ScheduleShiftUpdate,
  ScheduleUpdate,
} from '../types/schedule.js';

type ScheduleTx = Parameters<Parameters<typeof database.transaction>[0]>[0];

// Semua write jadwal lewat scope transaksi; repository memakai executor TX yang sama.
function transactionScope(tx: ScheduleTx): ReturnType<typeof createScheduleRepository> {
  const executor: ScheduleExecutor = {
    select: tx.select.bind(tx),
    insert: tx.insert.bind(tx),
    update: tx.update.bind(tx),
    delete: tx.delete.bind(tx),
  };
  return createScheduleRepository(executor);
}

const unitOfWork = createDrizzleUnitOfWork(database, transactionScope);
const readRepository = createScheduleRepository(database);

// Notfound membatalkan transaksi seperti legacy; hasil null/false dibawa error bertipe.
class ScheduleRollback<T> extends Error {
  constructor(readonly result: T) {
    super('penulisan jadwal dibatalkan');
    this.name = 'ScheduleRollback';
  }
}

function rollback<T>(result: T): never {
  throw new ScheduleRollback(result);
}

function isScheduleRollback<T>(error: unknown): error is ScheduleRollback<T> {
  return error instanceof ScheduleRollback;
}

export function listSchedules(): Promise<Schedule[]> {
  return readRepository.listSchedules();
}

export function findSchedule(id: number): Promise<Schedule | null> {
  return readRepository.findSchedule(id);
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function parseTimeRange(value: string): { start: string; end: string } | null {
  const match = /^(\d{1,2})[:.](\d{2})\s*[–—-]\s*(\d{1,2})[:.](\d{2})(?:\s*WIB)?$/i.exec(value.trim());
  if (!match) return null;
  const [, sh, sm, eh, em] = match;
  const startHour = Number(sh);
  const startMinute = Number(sm);
  const endHour = Number(eh);
  const endMinute = Number(em);
  if (!Number.isInteger(startHour) || startHour < 0 || startHour > 23) return null;
  if (!Number.isInteger(startMinute) || startMinute < 0 || startMinute > 59) return null;
  if (!Number.isInteger(endHour) || endHour < 0 || endHour > 23) return null;
  if (!Number.isInteger(endMinute) || endMinute < 0 || endMinute > 59) return null;
  const start = `${pad(startHour)}:${sm}:00`;
  const end = `${pad(endHour)}:${em}:00`;
  if (start >= end) return null;
  return { start, end };
}

export async function insertSchedule(
  input: ScheduleInput,
  actor?: number | null,
): Promise<Schedule> {
  const parsed = parseTimeRange(input.time);
  if (!parsed) throw new Error('INVALID_TIME');

  return unitOfWork.run(async (repository) => {
    const cleaner = await repository.findCleanerByNameForUpdate(input.staff);
    if (!cleaner) throw new Error('STAFF_NOT_FOUND');
    const cleanerId = Number(cleaner.id);

    if (input.status !== 'Nonaktif') {
      const overlap = await repository.findOverlap(
        cleanerId,
        input.date,
        parsed.start,
        parsed.end,
        undefined,
        input.isDaily ?? false,
      );
      if (overlap) throw new Error('SHIFT_CONFLICT');
    }

    const id = await repository.insertShift({
      cleanerId,
      date: input.date,
      start: parsed.start,
      end: parsed.end,
      status: input.status ?? 'Terjadwal',
      isDaily: input.isDaily ?? false,
    });
    const schedule = await repository.findSchedule(id);
    if (!schedule) throw new Error('Jadwal gagal dibaca setelah dibuat');

    if (actor != null) {
      await repository.writeAudit({
        adminId: actor,
        action: 'create',
        entityId: id,
        before: null,
        after: { ...schedule },
        summary: 'Buat jadwal baru',
      });
    }
    return schedule;
  });
}

export async function updateScheduleById(
  id: number,
  input: ScheduleUpdate,
  actor?: number | null,
): Promise<Schedule | null> {
  try {
    return await unitOfWork.run(async (repository) => {
      const initial = await repository.findShiftState(id);
      if (!initial) rollback(null);
      const initialCleanerId = Number(initial.cleanerId);

    let requestedCleanerId = initialCleanerId;
    if (input.staff !== undefined) {
      const cleaner = await repository.findCleanerByName(input.staff);
      if (!cleaner) throw new Error('STAFF_NOT_FOUND');
      requestedCleanerId = Number(cleaner.id);
    }

    const cleanerIds = [...new Set([initialCleanerId, requestedCleanerId])].sort((a, b) => a - b);
    for (const cleanerId of cleanerIds) {
      const locked = await repository.lockCleaner(
        cleanerId, input.staff !== undefined && cleanerId === requestedCleanerId,
      );
      if (!locked) throw new Error('STAFF_NOT_FOUND');
    }

    const current = await repository.lockShiftState(id);
    if (!current) rollback(null);
    if (Number(current.cleanerId) !== initialCleanerId) {
      throw new Error('SHIFT_CONFLICT');
    }

    const before = await repository.findSchedule(id);
    if (!before) rollback(null);

    let cleanerId = Number(current.cleanerId);
    const date = input.date ?? current.scheduleDate.toISOString().slice(0, 10);
    let start = String(current.startTime);
    let end = String(current.endTime);
    const status = input.status ?? current.status;
    const fields: ScheduleShiftUpdate = {};
    if (input.date !== undefined) fields.date = input.date;
    if (input.time !== undefined) {
      const parsed = parseTimeRange(input.time);
      if (!parsed) throw new Error('INVALID_TIME');
      start = parsed.start;
      end = parsed.end;
      fields.start = parsed.start;
      fields.end = parsed.end;
    }
    if (input.staff !== undefined) {
      cleanerId = requestedCleanerId;
      fields.cleanerId = cleanerId;
    }
    if (input.status !== undefined) fields.status = input.status;
    if (input.isDaily !== undefined) fields.isDaily = input.isDaily;

    const hasFields = Object.keys(fields).length > 0;
    const isDaily = input.isDaily ?? current.isDaily;
    if (hasFields && status !== 'Nonaktif') {
      const overlap = await repository.findOverlap(cleanerId, date, start, end, id, isDaily);
      if (overlap) throw new Error('SHIFT_CONFLICT');
    }
    if (hasFields) await repository.updateShift(id, fields);

    const schedule = await repository.findSchedule(id);
    const changed = hasFields && before != null && schedule != null
      && JSON.stringify(before) !== JSON.stringify(schedule);
    if (changed && actor != null && before != null && schedule != null) {
      await repository.writeAudit({
        adminId: actor,
        action: 'update',
        entityId: id,
        before: { ...before },
        after: { ...schedule },
        summary: 'Perbarui jadwal pelayanan',
      });
    }
      return schedule;
    });
  } catch (error) {
    if (isScheduleRollback<Schedule | null>(error)) return error.result;
    throw error;
  }
}

export async function deleteScheduleById(
  id: number,
  actor?: number | null,
): Promise<boolean> {
  try {
    return await unitOfWork.run(async (repository) => {
    const shift = await repository.findShiftState(id);
    if (!shift) rollback(false);

    const cleanerId = Number(shift.cleanerId);
    const lockedCleaner = await repository.lockCleaner(cleanerId);
    if (!lockedCleaner) throw new Error('STAFF_NOT_FOUND');

    const lockedShift = await repository.lockShiftState(id);
    if (!lockedShift) rollback(false);

    const before = await repository.findSchedule(id);
    await repository.deleteShift(id);

    if (actor != null && before != null) {
      await repository.writeAudit({
        adminId: actor,
        action: 'delete',
        entityId: id,
        before: { ...before },
        after: null,
        summary: 'Hapus jadwal',
      });
    }
    return true;
    });
  } catch (error) {
    if (isScheduleRollback<boolean>(error)) return error.result;
    throw error;
  }
}
