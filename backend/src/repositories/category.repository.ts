import { and, asc, eq, sql } from 'drizzle-orm';
import { database } from '../config/database.js';
import { faqs } from '../models/faqs.js';
import { serviceCategories } from '../models/service-categories.js';
import type {
  Category,
  CategoryInput,
  CategoryResource,
} from '../types/category.js';

// Proyeksi publik sama dengan query lama; icon_url dipetakan jadi icon.
const CATEGORY_COLUMNS = {
  id: serviceCategories.id,
  name: serviceCategories.name,
  resource: serviceCategories.resource,
  description: serviceCategories.description,
  icon: serviceCategories.iconUrl,
  isActive: serviceCategories.isActive,
  createdAt: serviceCategories.createdAt,
  updatedAt: serviceCategories.updatedAt,
} as const;

type CategoryRow = {
  id: number;
  name: string;
  resource: CategoryResource;
  description: string | null;
  icon: string | null;
  isActive: boolean | number;
  createdAt: Date;
  updatedAt: Date;
};

function mapCategory(row: CategoryRow): Category {
  return {
    id: Number(row.id),
    name: row.name,
    resource: row.resource,
    description: row.description,
    icon: row.icon,
    isActive: Number(row.isActive),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function findCategories(
  activeOnly: boolean,
  resource: CategoryResource = 'services',
): Promise<Category[]> {
  const rows = await database
    .select(CATEGORY_COLUMNS)
    .from(serviceCategories)
    .where(
      activeOnly
        ? and(eq(serviceCategories.resource, resource), eq(serviceCategories.isActive, true))
        : eq(serviceCategories.resource, resource),
    )
    .orderBy(asc(serviceCategories.name));
  return rows.map(mapCategory);
}

export async function listFaqCategoryNames(): Promise<string[]> {
  const rows = await database
    .select({ name: serviceCategories.name })
    .from(serviceCategories)
    .where(
      and(
        eq(serviceCategories.resource, 'faqs'),
        eq(serviceCategories.isActive, true),
      ),
    )
    .orderBy(asc(serviceCategories.name));
  return rows.map((row) => String(row.name));
}

export async function countFaqsUsingCategory(name: string): Promise<number> {
  const rows = await database
    .select({ total: sql<number>`COUNT(*)` })
    .from(faqs)
    .where(eq(faqs.category, name));
  return Number(rows[0]?.total ?? 0);
}

export async function renameFaqCategory(
  oldName: string,
  newName: string,
): Promise<void> {
  await database
    .update(faqs)
    .set({ category: newName })
    .where(eq(faqs.category, oldName));
}

export async function findCategoryById(
  id: number,
  activeOnly: boolean,
): Promise<Category | null> {
  const rows = await database
    .select(CATEGORY_COLUMNS)
    .from(serviceCategories)
    .where(
      activeOnly
        ? and(eq(serviceCategories.id, id), eq(serviceCategories.isActive, true))
        : eq(serviceCategories.id, id),
    )
    .limit(1);
  return rows[0] ? mapCategory(rows[0]) : null;
}

export async function insertCategory(
  input: CategoryInput,
  resource: CategoryResource = 'services',
): Promise<number> {
  const [result] = await database.insert(serviceCategories).values({
    name: input.name,
    resource,
    description: input.description,
    iconUrl: input.icon,
    isActive: input.isActive,
  });
  return Number(result.insertId);
}

export async function updateCategoryById(
  id: number,
  input: Partial<CategoryInput>,
): Promise<boolean> {
  // IF per field: absent mempertahankan nilai lama; null eksplisit jadi null;
  // false jadi 0. Input kosong tetap UPDATE sah.
  const [result] = await database
    .update(serviceCategories)
    .set({
      name: sql`IF(${input.name !== undefined}, ${input.name ?? ''}, ${serviceCategories.name})`,
      description: sql`IF(${input.description !== undefined}, ${input.description ?? null}, ${serviceCategories.description})`,
      iconUrl: sql`IF(${input.icon !== undefined}, ${input.icon ?? null}, ${serviceCategories.iconUrl})`,
      isActive: sql`IF(${input.isActive !== undefined}, ${input.isActive ?? false}, ${serviceCategories.isActive})`,
    })
    .where(eq(serviceCategories.id, id));
  return result.affectedRows > 0;
}

export async function deleteCategoryById(id: number): Promise<boolean> {
  const [result] = await database
    .delete(serviceCategories)
    .where(eq(serviceCategories.id, id));
  return result.affectedRows > 0;
}
