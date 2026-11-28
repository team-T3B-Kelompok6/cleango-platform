import {
  countFaqsUsingCategory as countFaqsUsingCategoryService,
  deleteCategoryById as deleteCategoryByIdService,
  findCategories as findCategoriesService,
  findCategoryById as findCategoryByIdService,
  insertCategory as insertCategoryService,
  listFaqCategoryNames as listFaqCategoryNamesService,
  renameFaqCategory as renameFaqCategoryService,
  updateCategoryById as updateCategoryByIdService,
} from '../../services/category.service.js';
import {
  deleteResourceCategoryById as deleteResourceCategoryByIdMaintenance,
  listPopularServiceCategories as listPopularServiceCategoriesMaintenance,
} from '../../services/category-maintenance.service.js';
import type {
  Category,
  CategoryDeleteResult,
  CategoryInput,
  CategoryResource,
  PopularServiceCategory,
} from '../../types/category.js';

export type { Category, CategoryInput, CategoryResource };
export type {
  CategoryDeleteResult,
  PopularServiceCategory,
} from '../../types/category.js';

// Shim kompatibilitas: semua fungsi delegasi ke service/repository.
export async function findCategories(
  activeOnly: boolean,
  resource: CategoryResource = 'services',
): Promise<Category[]> {
  return findCategoriesService(activeOnly, resource);
}

export async function listFaqCategoryNames(): Promise<string[]> {
  return listFaqCategoryNamesService();
}

export async function countFaqsUsingCategory(name: string): Promise<number> {
  return countFaqsUsingCategoryService(name);
}

export async function renameFaqCategory(
  oldName: string,
  newName: string,
): Promise<void> {
  return renameFaqCategoryService(oldName, newName);
}

export async function findCategoryById(
  id: number,
  activeOnly: boolean,
): Promise<Category | null> {
  return findCategoryByIdService(id, activeOnly);
}

export async function insertCategory(
  input: CategoryInput,
  resource: CategoryResource = 'services',
): Promise<Category> {
  return insertCategoryService(input, resource);
}

export async function updateCategoryById(
  id: number,
  input: Partial<CategoryInput>,
): Promise<Category | null> {
  return updateCategoryByIdService(id, input);
}

export async function deleteCategoryById(id: number): Promise<boolean> {
  return deleteCategoryByIdService(id);
}

export async function deleteResourceCategoryById(
  id: number,
  options: { deleteServices?: boolean } = {},
): Promise<CategoryDeleteResult> {
  return deleteResourceCategoryByIdMaintenance(id, options);
}

export async function listPopularServiceCategories(
  limit: number,
): Promise<PopularServiceCategory[]> {
  return listPopularServiceCategoriesMaintenance(limit);
}
