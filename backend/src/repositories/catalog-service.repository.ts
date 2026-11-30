import { and, asc, avg, count, desc, eq, inArray, isNull, like, sql } from 'drizzle-orm';
import type { database } from '../config/database.js';
import { bookings } from '../models/bookings.js';
import { reviewPhotos } from '../models/review-photos.js';
import { reviews } from '../models/reviews.js';
import { serviceCategories } from '../models/service-categories.js';
import { serviceInclusions } from '../models/service-inclusions.js';
import { services } from '../models/services.js';
import { users } from '../models/users.js';
import type {
  CatalogServiceInsertRecord,
  CatalogServiceUpdateRecord,
  PublicServiceReview,
  Service,
  ServiceFilters,
  ServiceInclusion,
  ServiceReviewStats,
  ServiceSummary,
} from '../types/catalog-service.js';

// Hanya operasi query Drizzle; database dan TX punya bentuk yang sama.
type CatalogServiceDb = typeof database;
export type CatalogServiceExecutor = Pick<
  CatalogServiceDb,
  'select' | 'insert' | 'update' | 'delete'
>;

export async function removeCatalogService(
  executor: Pick<CatalogServiceExecutor, 'delete' | 'update'>,
  id: number,
): Promise<boolean> {
  const available = and(eq(services.id, id), isNull(services.archivedAt));
  try {
    const [result] = await executor.delete(services).where(available);
    return result.affectedRows > 0;
  } catch (error) {
    const failure = error as { code?: string; cause?: { code?: string } };
    if (![failure?.code, failure?.cause?.code].includes('ER_ROW_IS_REFERENCED_2')) throw error;
    const [result] = await executor.update(services)
      .set({ isActive: false, archivedAt: sql`UTC_TIMESTAMP()` })
      .where(available);
    return result.affectedRows > 0;
  }
}

const SERVICE_COLUMNS = {
  id: services.id,
  categoryId: services.categoryId,
  categoryName: serviceCategories.name,
  categoryIconUrl: serviceCategories.iconUrl,
  name: services.name,
  description: services.description,
  price: services.price,
  durationMinutes: services.durationMinutes,
  imageUrl: services.imageUrl,
  isActive: services.isActive,
  createdAt: services.createdAt,
  updatedAt: services.updatedAt,
} as const;

type ServiceRow = {
  id: number;
  categoryId: number;
  categoryName: string;
  categoryIconUrl: string | null;
  name: string;
  description: string | null;
  price: string;
  durationMinutes: number;
  imageUrl: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
};

// Proyeksi legacy: decimal ORM string menjadi number, boolean ORM menjadi 0/1.
function toService(row: ServiceRow): Service {
  return {
    id: Number(row.id),
    categoryId: Number(row.categoryId),
    categoryName: row.categoryName,
    categoryIconUrl: row.categoryIconUrl,
    name: row.name,
    description: row.description,
    price: Number(row.price),
    durationMinutes: Number(row.durationMinutes),
    imageUrl: row.imageUrl,
    isActive: row.isActive ? 1 : 0,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function createCatalogServiceRepository(executor: CatalogServiceExecutor) {
  return {
    async listServices(filters: ServiceFilters): Promise<Service[]> {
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
            filters.activeOnly
              ? and(
                  eq(services.isActive, true),
                  eq(serviceCategories.isActive, true),
                )
              : undefined,
            filters.search != null
              ? like(services.name, `%${filters.search}%`)
              : undefined,
            filters.categoryId != null
              ? eq(services.categoryId, filters.categoryId)
              : undefined,
          ),
        )
        .orderBy(asc(services.name));
      return rows.map(toService);
    },

    async findService(id: number, activeOnly: boolean): Promise<Service | null> {
      const rows = await executor
        .select(SERVICE_COLUMNS)
        .from(services)
        .innerJoin(
          serviceCategories,
          eq(serviceCategories.id, services.categoryId),
        )
        .where(
          and(
            eq(services.id, id),
            isNull(services.archivedAt),
            activeOnly
              ? and(
                  eq(services.isActive, true),
                  eq(serviceCategories.isActive, true),
                )
              : undefined,
          ),
        )
        .limit(1);
      const row = rows[0];
      return row ? toService(row) : null;
    },

    async findInclusions(serviceId: number): Promise<ServiceInclusion[]> {
      const rows = await executor
        .select({
          id: serviceInclusions.id,
          description: serviceInclusions.description,
          sortOrder: serviceInclusions.sortOrder,
        })
        .from(serviceInclusions)
        .where(eq(serviceInclusions.serviceId, serviceId))
        .orderBy(asc(serviceInclusions.sortOrder), asc(serviceInclusions.id));
      return rows.map((row) => ({
        id: Number(row.id),
        description: row.description,
        sortOrder: Number(row.sortOrder),
      }));
    },

    async findReviewStats(serviceId: number): Promise<ServiceReviewStats> {
      const rows = await executor
        .select({
          reviewCount: count(),
          rating: avg(reviews.rating),
          satisfactionPercentage: sql<number>`ROUND(AVG(${reviews.rating} >= 4) * 100)`.mapWith(
            Number,
          ),
        })
        .from(reviews)
        .innerJoin(bookings, eq(bookings.id, reviews.bookingId))
        .where(
          and(
            eq(reviews.serviceId, serviceId),
            eq(bookings.status, 'completed'),
          ),
        );
      const row = rows[0];
      return {
        rating:
          row?.rating === null || row?.rating === undefined
            ? null
            : Number(row.rating),
        reviewCount: Number(row?.reviewCount ?? 0),
        satisfactionPercentage: Number(row?.satisfactionPercentage ?? 0),
      };
    },

    async findSummary(serviceIds: number[]): Promise<ServiceSummary[]> {
      if (serviceIds.length === 0) return [];

      const reviewRows = await executor
        .select({
          serviceId: reviews.serviceId,
          reviewCount: count(),
          rating: avg(reviews.rating),
        })
        .from(reviews)
        .innerJoin(bookings, eq(bookings.id, reviews.bookingId))
        .where(
          and(
            inArray(reviews.serviceId, serviceIds),
            eq(bookings.status, 'completed'),
          ),
        )
        .groupBy(reviews.serviceId);

      const bookingRows = await executor
        .select({
          serviceId: bookings.serviceId,
          orderCount: count(),
        })
        .from(bookings)
        .where(
          and(
            inArray(bookings.serviceId, serviceIds),
            eq(bookings.status, 'completed'),
          ),
        )
        .groupBy(bookings.serviceId);

      const byId = new Map<number, ServiceSummary>();
      for (const row of reviewRows) {
        const id = Number(row.serviceId);
        byId.set(id, {
          serviceId: id,
          rating:
            row.rating === null || row.rating === undefined
              ? null
              : Number(row.rating),
          reviewCount: Number(row.reviewCount ?? 0),
          orderCount: 0,
        });
      }
      for (const row of bookingRows) {
        const id = Number(row.serviceId);
        const existing = byId.get(id);
        if (existing) {
          existing.orderCount = Number(row.orderCount ?? 0);
        } else {
          byId.set(id, {
            serviceId: id,
            rating: null,
            reviewCount: 0,
            orderCount: Number(row.orderCount ?? 0),
          });
        }
      }

      // Urutan dan duplikat serviceIds input dipertahankan seperti legacy.
      return serviceIds.map(
        (id) =>
          byId.get(id) ?? {
            serviceId: id,
            rating: null,
            reviewCount: 0,
            orderCount: 0,
          },
      );
    },

    async listReviews(
      serviceId: number,
      page: number,
      limit: number,
    ): Promise<PublicServiceReview[]> {
      const offset = (page - 1) * limit;
      const rows = await executor
        .select({
          id: reviews.id,
          name: users.name,
          avatarUrl: users.avatarUrl,
          rating: reviews.rating,
          comment: reviews.comment,
          createdAt: reviews.createdAt,
        })
        .from(reviews)
        .innerJoin(users, eq(users.id, reviews.customerId))
        .innerJoin(bookings, eq(bookings.id, reviews.bookingId))
        .where(
          and(
            eq(reviews.serviceId, serviceId),
            eq(bookings.status, 'completed'),
          ),
        )
        .orderBy(desc(reviews.createdAt), desc(reviews.id))
        .limit(limit)
        .offset(offset);
      if (rows.length === 0) return [];

      const reviewIds = rows.map((row) => Number(row.id));
      const photoRows = await executor
        .select({
          reviewId: reviewPhotos.reviewId,
          url: reviewPhotos.photoUrl,
        })
        .from(reviewPhotos)
        .where(inArray(reviewPhotos.reviewId, reviewIds))
        .orderBy(asc(reviewPhotos.sortOrder), asc(reviewPhotos.id));

      const photos = new Map<number, string[]>();
      for (const photo of photoRows) {
        const reviewId = Number(photo.reviewId);
        const list = photos.get(reviewId) ?? [];
        list.push(String(photo.url));
        photos.set(reviewId, list);
      }

      return rows.map((row) => ({
        id: String(row.id),
        name: row.name,
        avatarUrl: row.avatarUrl ?? null,
        rating: Number(row.rating),
        comment: row.comment ?? '',
        createdAt: new Date(row.createdAt).toISOString(),
        photos: photos.get(Number(row.id)) ?? [],
      }));
    },

    async insertService(record: CatalogServiceInsertRecord): Promise<number> {
      const [result] = await executor.insert(services).values({
        categoryId: record.categoryId,
        name: record.name,
        slug: record.slug,
        description: record.description,
        price: String(record.price),
        durationMinutes: record.durationMinutes,
        imageUrl: record.imageUrl,
        isActive: record.isActive,
      });
      return Number(result.insertId);
    },

    async updateService(
      id: number,
      record: CatalogServiceUpdateRecord,
    ): Promise<boolean> {
      const set: Partial<typeof services.$inferInsert> = {};
      if (record.categoryId !== undefined) set.categoryId = record.categoryId;
      if (record.name !== undefined) set.name = record.name;
      if (record.description !== undefined)
        set.description = record.description;
      if (record.price !== undefined) set.price = String(record.price);
      if (record.durationMinutes !== undefined)
        set.durationMinutes = record.durationMinutes;
      if (record.imageUrl !== undefined) set.imageUrl = record.imageUrl;
      if (record.isActive !== undefined) set.isActive = record.isActive;

      // Legacy tetap mengeksekusi UPDATE meski tidak ada kolom berubah;
      // FOUND_ROWS mysql2 membuat baris yang cocok terhitung. `name = name`
      // menjaga updated_at agar tidak bergerak saat nilai memang sama.
      const [result] = await executor
        .update(services)
        .set(
          Object.keys(set).length > 0
            ? set
            : { name: sql`${services.name}` },
        )
        .where(and(eq(services.id, id), isNull(services.archivedAt)));
      return result.affectedRows > 0;
    },

    async deleteService(id: number): Promise<boolean> {
      return removeCatalogService(executor, id);
    },
  };
}
