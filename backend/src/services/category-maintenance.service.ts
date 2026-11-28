import { database } from '../config/database.js';
import { createDrizzleUnitOfWork } from '../db/uow.js';
import { createCategoryMaintenanceRepository } from '../repositories/category-maintenance.repository.js';
import type {
  CategoryDeleteResult,
  PopularServiceCategory,
} from '../types/category.js';

// Error penghalang lokal: dilempar di callback agar TX rollback, lalu dipetakan
// jadi union result. Error SQL asli tidak pernah diganti atau dibungkus.
type BlockedResult = Extract<
  CategoryDeleteResult,
  'in_use_by_services' | 'in_use_by_orders'
>;

class BlockedCategoryError extends Error {
  result: BlockedResult;

  constructor(result: BlockedResult) {
    super(`kategori ${result}`);
    this.name = 'BlockedCategoryError';
    this.result = result;
  }
}

export interface DeleteResourceCategoryOptions {
  deleteServices?: boolean;
}

export async function deleteResourceCategoryById(
  id: number,
  options: DeleteResourceCategoryOptions = {},
): Promise<CategoryDeleteResult> {
  const uow = createDrizzleUnitOfWork(database, (tx) => ({
    maintenance: createCategoryMaintenanceRepository(tx),
  }));

  try {
    return await uow.run(async (scope) => {
      // Semua layanan kategori, termasuk nonaktif.
      const serviceCount = await scope.maintenance.countServices(id);
      if (serviceCount > 0 && !options.deleteServices) {
        throw new BlockedCategoryError('in_use_by_services');
      }

      if (serviceCount > 0) {
        // Semua booking, tanpa filter status.
        const orderCount = await scope.maintenance.countBookings(id);
        if (orderCount > 0) throw new BlockedCategoryError('in_use_by_orders');
        await scope.maintenance.deleteServices(id);
      }

      const affectedRows = await scope.maintenance.deleteCategory(id);
      return affectedRows > 0 ? 'deleted' : 'not_found';
    });
  } catch (error) {
    if (error instanceof BlockedCategoryError) return error.result;
    throw error;
  }
}

export async function listPopularServiceCategories(
  limit: number,
): Promise<PopularServiceCategory[]> {
  const safeLimit = Math.min(Math.max(Math.trunc(limit) || 8, 1), 50);
  return createCategoryMaintenanceRepository(database).listPopular(safeLimit);
}
