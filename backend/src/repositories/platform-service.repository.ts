import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { removeCatalogService } from './catalog-service.repository.js';
import type { database } from '../config/database.js';
import { serviceCategories } from '../models/service-categories.js';
import { serviceInclusions } from '../models/service-inclusions.js';
import { services } from '../models/services.js';
import type {
  PlatformService,
  PlatformServiceFilters,
  PlatformServiceInsertRecord,
  PlatformServiceUpdateRecord,
  ServiceSort,
} from '../types/platform-service.js';

// Hanya operasi query Drizzle; database dan TX punya bentuk yang sama.
type PlatformServiceDb = typeof database;
export type PlatformServiceExecutor = Pick<
  PlatformServiceDb,
  'select' | 'insert' | 'update' | 'delete'
>;

type ServiceRow = {
  id: number;
  name: string;
  category: string;
  duration: string;
  price: string;
  description: string;
  active: boolean;
  imageUrl: string | null;
};

// COALESCE dan CONCAT dipakai agar hasil baca sama dengan proyeksi legacy.
const durationExpression = sql<string>`COALESCE(${services.durationLabel}, CONCAT(${services.durationMinutes}, ' menit'))`;
const descriptionExpression = sql<string>`COALESCE(${services.description}, '')`;

const SERVICE_COLUMNS = {
  id: services.id,
  name: services.name,
  category: serviceCategories.name,
  duration: durationExpression,
  price: services.price,
  description: descriptionExpression,
  active: services.isActive,
  imageUrl: services.imageUrl,
} as const;

function sortOrders(sort: ServiceSort | undefined) {
  switch (sort) {
    case 'price':
      return [asc(services.price), asc(services.name)];
    case 'category':
      return [asc(serviceCategories.name), asc(services.name)];
    case 'newest':
      return [desc(services.createdAt), desc(services.id)];
    case 'name':
    default:
      return [asc(services.name)];
  }
}

async function replaceFeatures(
  executor: PlatformServiceExecutor,
  serviceId: number,
  features: string[],
): Promise<void> {
  await executor
    .delete(serviceInclusions)
    .where(eq(serviceInclusions.serviceId, serviceId));
  for (const [index, description] of features.entries()) {
    await executor.insert(serviceInclusions).values({
      serviceId,
      description,
      sortOrder: index + 1,
    });
  }
}

async function attachFeatures(
  executor: PlatformServiceExecutor,
  rows: ServiceRow[],
): Promise<PlatformService[]> {
  if (!rows.length) return [];
  const features = await executor
    .select({
      serviceId: serviceInclusions.serviceId,
      description: serviceInclusions.description,
    })
    .from(serviceInclusions)
    .where(
      inArray(
        serviceInclusions.serviceId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(
      asc(serviceInclusions.serviceId),
      asc(serviceInclusions.sortOrder),
      asc(serviceInclusions.id),
    );

  const featuresByService = new Map<number, string[]>();
  for (const feature of features) {
    const list = featuresByService.get(feature.serviceId) ?? [];
    list.push(feature.description);
    featuresByService.set(feature.serviceId, list);
  }

  return rows.map((row) => ({
    id: String(row.id),
    name: row.name,
    category: row.category,
    duration: row.duration,
    // decimal model mode string dipetakan ke Number untuk hasil publik.
    price: Number(row.price),
    description: row.description,
    active: Boolean(row.active),
    imageUrl: row.imageUrl ?? null,
    features: featuresByService.get(row.id) ?? [],
  }));
}

export function createPlatformServiceRepository(executor: PlatformServiceExecutor) {
  return {
    async listPlatformServices(
      filters: PlatformServiceFilters = {},
    ): Promise<PlatformService[]> {
      const search = filters.search
        ? sql`(${services.name} LIKE ${`%${filters.search}%`} OR COALESCE(${services.description}, '') LIKE ${`%${filters.search}%`})`
        : undefined;

      const rows = await executor
        .select(SERVICE_COLUMNS)
        .from(services)
        .innerJoin(
          serviceCategories,
          eq(serviceCategories.id, services.categoryId),
        )
        .where(
          and(
            isNull(services.archivedAt),
            search,
            filters.category
              ? eq(serviceCategories.name, filters.category)
              : undefined,
            filters.activeOnly ? eq(services.isActive, true) : undefined,
          ),
        )
        .orderBy(...sortOrders(filters.sort));

      return attachFeatures(executor, rows);
    },

    async findPlatformService(id: number): Promise<PlatformService | null> {
      const rows = await executor
        .select(SERVICE_COLUMNS)
        .from(services)
        .innerJoin(
          serviceCategories,
          eq(serviceCategories.id, services.categoryId),
        )
        .where(and(eq(services.id, id), isNull(services.archivedAt)))
        .limit(1);
      return (await attachFeatures(executor, rows))[0] ?? null;
    },

    async existsService(id: number): Promise<boolean> {
      const rows = await executor
        .select({ id: services.id })
        .from(services)
        .where(and(eq(services.id, id), isNull(services.archivedAt)))
        .limit(1)
        .for('update');
      return rows.length > 0;
    },

    async findActiveServiceCategoryId(
      name: string,
    ): Promise<number | null> {
      const rows = await executor
        .select({ id: serviceCategories.id })
        .from(serviceCategories)
        .where(
          and(
            eq(serviceCategories.name, name),
            eq(serviceCategories.resource, 'services'),
            eq(serviceCategories.isActive, true),
          ),
        )
        .limit(1);
      return rows[0]?.id ?? null;
    },

    async insertService(record: PlatformServiceInsertRecord): Promise<number> {
      const [result] = await executor.insert(services).values({
        categoryId: record.categoryId,
        name: record.name,
        slug: record.slug,
        description: record.description,
        price: String(record.price),
        durationMinutes: record.durationMinutes,
        durationLabel: record.durationLabel,
        isActive: record.isActive,
        imageUrl: record.imageUrl,
      });
      const id = Number(result.insertId);
      await replaceFeatures(executor, id, record.features);
      return id;
    },

    async updateService(
      id: number,
      record: PlatformServiceUpdateRecord,
    ): Promise<void> {
      const set: Partial<typeof services.$inferInsert> = {};
      if (record.name !== undefined) set.name = record.name;
      if (record.categoryId !== undefined) set.categoryId = record.categoryId;
      if (record.durationLabel !== undefined)
        set.durationLabel = record.durationLabel;
      if (record.durationMinutes !== undefined)
        set.durationMinutes = record.durationMinutes;
      if (record.price !== undefined) set.price = String(record.price);
      if (record.description !== undefined) set.description = record.description;
      if (record.isActive !== undefined) set.isActive = record.isActive;
      if (record.imageUrl !== undefined) set.imageUrl = record.imageUrl;

      if (Object.keys(set).length > 0) {
        await executor.update(services).set(set)
          .where(and(eq(services.id, id), isNull(services.archivedAt)));
      }
      if (record.features !== undefined) {
        await replaceFeatures(executor, id, record.features);
      }
    },

    async deleteService(id: number): Promise<boolean> {
      return removeCatalogService(executor, id);
    },
  };
}
