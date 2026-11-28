import { database } from '../config/database.js';
import { createDrizzleUnitOfWork } from '../db/uow.js';
import {
  createPlatformServiceRepository,
  type PlatformServiceExecutor,
} from '../repositories/platform-service.repository.js';
import type {
  PlatformService,
  PlatformServiceFilters,
  PlatformServiceInput,
  PlatformServiceUpdateRecord,
} from '../types/platform-service.js';

type PlatformServiceTx = Parameters<
  Parameters<typeof database.transaction>[0]
>[0];

// TX dibungkus repository; write layanan dan fasilitasnya memakai executor TX yang sama.
function transactionScope(tx: PlatformServiceTx) {
  const executor: PlatformServiceExecutor = {
    select: tx.select.bind(tx),
    insert: tx.insert.bind(tx),
    update: tx.update.bind(tx),
    delete: tx.delete.bind(tx),
  };
  return createPlatformServiceRepository(executor);
}

const unitOfWork = createDrizzleUnitOfWork(database, transactionScope);
const readRepository = createPlatformServiceRepository(database);

// Layanan tidak ditemukan tetap membatalkan transaksi; hasil null dibawa error bertipe.
class PlatformServiceRollback extends Error {
  constructor(readonly result: PlatformService | null) {
    super('platform service write dibatalkan');
    this.name = 'PlatformServiceRollback';
  }
}

function rollback(result: PlatformService | null): never {
  throw new PlatformServiceRollback(result);
}

function isPlatformServiceRollback(
  error: unknown,
): error is PlatformServiceRollback {
  return error instanceof PlatformServiceRollback;
}

export async function listPlatformServices(
  filters: PlatformServiceFilters = {},
): Promise<PlatformService[]> {
  return readRepository.listPlatformServices(filters);
}

export async function findPlatformService(
  id: number,
): Promise<PlatformService | null> {
  return readRepository.findPlatformService(id);
}

// Slug dan penolakan kategori adalah keputusan service, bukan query repository.
export async function insertPlatformService(
  input: PlatformServiceInput,
): Promise<PlatformService> {
  const slugBase =
    input.name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'layanan';
  const slug = `${slugBase}-${Date.now().toString(36)}`;

  const id = await unitOfWork.run(async (repository) => {
    const categoryId = await repository.findActiveServiceCategoryId(
      input.category,
    );
    if (categoryId === null) throw new Error('CATEGORY_NOT_FOUND');
    return repository.insertService({
      categoryId,
      name: input.name,
      slug,
      description: input.description,
      price: input.price,
      durationMinutes: input.durationMinutes,
      durationLabel: input.duration,
      isActive: input.active,
      imageUrl: input.imageUrl,
      features: input.features,
    });
  });

  const service = await readRepository.findPlatformService(id);
  if (!service) throw new Error('Layanan gagal dibaca setelah dibuat');
  return service;
}

export async function updatePlatformService(
  id: number,
  input: Partial<PlatformServiceInput>,
): Promise<PlatformService | null> {
  try {
    await unitOfWork.run(async (repository) => {
      if (!(await repository.existsService(id))) rollback(null);

      const record: PlatformServiceUpdateRecord = {};
      if (input.name !== undefined) record.name = input.name;
      if (input.category !== undefined) {
        const categoryId = await repository.findActiveServiceCategoryId(
          input.category,
        );
        if (categoryId === null) throw new Error('CATEGORY_NOT_FOUND');
        record.categoryId = categoryId;
      }
      if (input.duration !== undefined) record.durationLabel = input.duration;
      if (input.durationMinutes !== undefined)
        record.durationMinutes = input.durationMinutes;
      if (input.price !== undefined) record.price = input.price;
      if (input.description !== undefined) record.description = input.description;
      if (input.active !== undefined) record.isActive = input.active;
      if (input.imageUrl !== undefined) record.imageUrl = input.imageUrl;
      if (input.features !== undefined) record.features = input.features;

      await repository.updateService(id, record);
    });
  } catch (error) {
    if (isPlatformServiceRollback(error)) return error.result;
    throw error;
  }

  return readRepository.findPlatformService(id);
}

export async function deletePlatformService(id: number): Promise<boolean> {
  return readRepository.deleteService(id);
}
