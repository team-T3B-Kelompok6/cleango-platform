import { database } from '../config/database.js';
import { createDrizzleUnitOfWork } from '../db/uow.js';
import { createCutiRepository, type CutiExecutor } from '../repositories/cuti.repository.js';
import type { Cuti, CutiFields, CutiInput, CutiUpdate } from '../types/cuti.js';

type CutiTx = Parameters<Parameters<typeof database.transaction>[0]>[0];

function transactionScope(tx: CutiTx): ReturnType<typeof createCutiRepository> {
  const executor: CutiExecutor = {
    select: tx.select.bind(tx),
    insert: tx.insert.bind(tx),
    update: tx.update.bind(tx),
    delete: tx.delete.bind(tx),
  };
  return createCutiRepository(executor);
}

const unitOfWork = createDrizzleUnitOfWork(database, transactionScope);
const readRepository = createCutiRepository(database);

class CutiRollback<T> extends Error {
  constructor(readonly result: T) {
    super('penulisan cuti dibatalkan');
    this.name = 'CutiRollback';
  }
}

function rollback<T>(result: T): never {
  throw new CutiRollback(result);
}

function isCutiRollback<T>(error: unknown): error is CutiRollback<T> {
  return error instanceof CutiRollback;
}

function assertDateRange(startDate: string, endDate: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    throw new Error('INVALID_DATE');
  }
  if (endDate < startDate) throw new Error('INVALID_DATE');
}

export function listCutis(): Promise<Cuti[]> {
  return readRepository.listCutis();
}

export function findCuti(id: number): Promise<Cuti | null> {
  return readRepository.findCuti(id);
}

export function cleanerOnLeave(cleanerId: number, date: string): Promise<boolean> {
  return readRepository.cleanerOnLeave(cleanerId, date);
}

export async function insertCuti(input: CutiInput, actor?: number | null): Promise<Cuti> {
  assertDateRange(input.startDate, input.endDate);
  return unitOfWork.run(async (repository) => {
    const cleaner = await repository.findCleanerByNameForUpdate(input.staff);
    if (!cleaner) throw new Error('STAFF_NOT_FOUND');
    const cleanerId = Number(cleaner.id);
    const status = input.status ?? 'Cuti';
    if (status !== 'Nonaktif') {
      if (await repository.findOverlap(cleanerId, input.startDate, input.endDate)) {
        throw new Error('CUTI_OVERLAP');
      }
      if (await repository.hasActiveBooking(cleanerId, input.startDate, input.endDate)) {
        throw new Error('ACTIVE_BOOKING');
      }
    }
    const id = await repository.insertCuti({
      cleanerId,
      startDate: input.startDate,
      endDate: input.endDate,
      status,
    });
    const cuti = await repository.findCuti(id);
    if (!cuti) throw new Error('Cuti gagal dibaca setelah dibuat');
    if (actor != null) {
      await repository.writeAudit({
        adminId: actor,
        action: 'create',
        entityId: id,
        before: null,
        after: { ...cuti },
        summary: 'Buat cuti baru',
      });
    }
    return cuti;
  });
}

export async function updateCutiById(
  id: number,
  input: CutiUpdate,
  actor?: number | null,
): Promise<Cuti | null> {
  try {
    return await unitOfWork.run(async (repository) => {
      const initial = await repository.findCutiState(id);
      if (!initial) rollback(null);
      const initialCleanerId = Number(initial.cleanerId);
      let requestedCleanerId = initialCleanerId;
      if (input.staff !== undefined) {
        const cleaner = await repository.findCleanerByName(input.staff);
        if (!cleaner) throw new Error('STAFF_NOT_FOUND');
        requestedCleanerId = Number(cleaner.id);
      }
      for (const cleanerId of [...new Set([initialCleanerId, requestedCleanerId])].sort((a, b) => a - b)) {
        if (!(await repository.lockCleaner(cleanerId))) throw new Error('STAFF_NOT_FOUND');
      }
      const current = await repository.lockCutiState(id);
      if (!current) rollback(null);
      if (Number(current.cleanerId) !== initialCleanerId) throw new Error('CUTI_OVERLAP');

      const before = await repository.findCuti(id);
      const fields: CutiFields = {};
      let cleanerId = initialCleanerId;
      const startDate = input.startDate ?? current.startDate.toISOString().slice(0, 10);
      const endDate = input.endDate ?? current.endDate.toISOString().slice(0, 10);
      const status = input.status ?? current.status;
      assertDateRange(startDate, endDate);
      if (input.staff !== undefined) {
        cleanerId = requestedCleanerId;
        fields.cleanerId = cleanerId;
      }
      if (input.startDate !== undefined) fields.startDate = input.startDate;
      if (input.endDate !== undefined) fields.endDate = input.endDate;
      if (input.status !== undefined) fields.status = input.status;

      const hasFields = Object.keys(fields).length > 0;
      if (hasFields && status !== 'Nonaktif') {
        if (await repository.findOverlap(cleanerId, startDate, endDate, id)) throw new Error('CUTI_OVERLAP');
        if (await repository.hasActiveBooking(cleanerId, startDate, endDate)) throw new Error('ACTIVE_BOOKING');
      }
      if (hasFields) await repository.updateCuti(id, fields);

      const cuti = await repository.findCuti(id);
      const changed = hasFields && before != null && cuti != null && JSON.stringify(before) !== JSON.stringify(cuti);
      if (changed && actor != null && before != null && cuti != null) {
        await repository.writeAudit({
          adminId: actor,
          action: 'update',
          entityId: id,
          before: { ...before },
          after: { ...cuti },
          summary: 'Perbarui data cuti',
        });
      }
      return cuti;
    });
  } catch (error) {
    if (isCutiRollback<Cuti | null>(error)) return error.result;
    throw error;
  }
}

export async function deleteCutiById(id: number, actor?: number | null): Promise<boolean> {
  try {
    return await unitOfWork.run(async (repository) => {
      const current = await repository.findCutiState(id);
      if (!current) rollback(false);
      if (!(await repository.lockCleaner(Number(current.cleanerId)))) throw new Error('STAFF_NOT_FOUND');
      if (!(await repository.lockCutiState(id))) rollback(false);
      const before = await repository.findCuti(id);
      await repository.deleteCuti(id);
      if (actor != null && before != null) {
        await repository.writeAudit({
          adminId: actor,
          action: 'delete',
          entityId: id,
          before: { ...before },
          after: null,
          summary: 'Hapus cuti',
        });
      }
      return true;
    });
  } catch (error) {
    if (isCutiRollback<boolean>(error)) return error.result;
    throw error;
  }
}
