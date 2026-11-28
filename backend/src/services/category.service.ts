import {
  countFaqsUsingCategory as countFaqsUsingCategoryRepo,
  deleteCategoryById as deleteCategoryByIdRepo,
  findCategories as findCategoriesRepo,
  findCategoryById as findCategoryByIdRepo,
  insertCategory as insertCategoryRepo,
  listFaqCategoryNames as listFaqCategoryNamesRepo,
  renameFaqCategory as renameFaqCategoryRepo,
  updateCategoryById as updateCategoryByIdRepo,
} from '../repositories/category.repository.js';
import type {
  Category,
  CategoryInput,
  CategoryResource,
} from '../types/category.js';

export async function findCategories(
  activeOnly: boolean,
  resource: CategoryResource = 'services',
): Promise<Category[]> {
  return findCategoriesRepo(activeOnly, resource);
}

export async function listFaqCategoryNames(): Promise<string[]> {
  return listFaqCategoryNamesRepo();
}

export async function countFaqsUsingCategory(name: string): Promise<number> {
  return countFaqsUsingCategoryRepo(name);
}

// No-op sebelum query, sesuai kontrak lama.
export async function renameFaqCategory(
  oldName: string,
  newName: string,
): Promise<void> {
  if (oldName === newName) return;
  await renameFaqCategoryRepo(oldName, newName);
}

export async function findCategoryById(
  id: number,
  activeOnly: boolean,
): Promise<Category | null> {
  return findCategoryByIdRepo(id, activeOnly);
}

// Readback tanpa transaksi baru, sesuai kontrak lama.
export async function insertCategory(
  input: CategoryInput,
  resource: CategoryResource = 'services',
): Promise<Category> {
  const id = await insertCategoryRepo(input, resource);
  const category = await findCategoryByIdRepo(id, false);
  if (!category) throw new Error('Kategori gagal dibaca setelah dibuat');
  return category;
}

export async function updateCategoryById(
  id: number,
  input: Partial<CategoryInput>,
): Promise<Category | null> {
  const updated = await updateCategoryByIdRepo(id, input);
  if (!updated) return null;
  return findCategoryByIdRepo(id, false);
}

export async function deleteCategoryById(id: number): Promise<boolean> {
  return deleteCategoryByIdRepo(id);
}
