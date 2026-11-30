import { and, asc, count, desc, eq, min, sql } from 'drizzle-orm';
import type { database } from '../config/database.js';
import { bookings } from '../models/bookings.js';
import { services } from '../models/services.js';
import { serviceCategories } from '../models/service-categories.js';
import type { PopularServiceCategory } from '../types/category.js';

type CategoryMaintenanceDatabase = typeof database;

// database dan TX Drizzle punya bentuk yang sama; repository hanya butuh akses data.
export type CategoryMaintenanceExecutor = Pick<
  CategoryMaintenanceDatabase,
  'select' | 'insert' | 'update' | 'delete'
>;

export interface CategoryMaintenanceRepository {
  countServices(categoryId: number): Promise<number>;
  countBookings(categoryId: number): Promise<number>;
  deleteServices(categoryId: number): Promise<void>;
  deleteCategory(categoryId: number): Promise<number>;
  listPopular(limit: number): Promise<PopularServiceCategory[]>;
}

export function createCategoryMaintenanceRepository(
  executor: CategoryMaintenanceExecutor,
): CategoryMaintenanceRepository {
  // serviceCount dan firstServiceId hanya layanan aktif; ID aktif terkecil = MIN(id).
  const activeServiceStats = executor
    .select({
      categoryId: services.categoryId,
      serviceCount: count(services.id).as('service_count'),
      firstServiceId: min(services.id).as('first_service_id'),
    })
    .from(services)
    .where(eq(services.isActive, true))
    .groupBy(services.categoryId)
    .as('active_service_stats');

  // Pesanan completed milik SEMUA layanan kategori, termasuk layanan nonaktif.
  const completedOrderStats = executor
    .select({
      categoryId: services.categoryId,
      orderCount: count(bookings.id).as('order_count'),
    })
    .from(bookings)
    .innerJoin(services, eq(bookings.serviceId, services.id))
    .where(eq(bookings.status, 'completed'))
    .groupBy(services.categoryId)
    .as('completed_order_stats');

  const serviceCount = sql<number>`COALESCE(${activeServiceStats.serviceCount}, 0)`;
  const orderCount = sql<number>`COALESCE(${completedOrderStats.orderCount}, 0)`;

  return {
    async countServices(categoryId) {
      const rows = await executor
        .select({ total: sql<number>`COUNT(*)` })
        .from(services)
        .where(eq(services.categoryId, categoryId));
      return Number(rows[0]?.total ?? 0);
    },

    async countBookings(categoryId) {
      // Tanpa filter status: booking apa pun ikut menghalangi.
      const rows = await executor
        .select({ total: sql<number>`COUNT(*)` })
        .from(bookings)
        .innerJoin(services, eq(bookings.serviceId, services.id))
        .where(eq(services.categoryId, categoryId));
      return Number(rows[0]?.total ?? 0);
    },

    async deleteServices(categoryId) {
      await executor.delete(services).where(eq(services.categoryId, categoryId));
    },

    async deleteCategory(categoryId) {
      const [result] = await executor
        .delete(serviceCategories)
        .where(eq(serviceCategories.id, categoryId));
      return result.affectedRows;
    },

    async listPopular(limit) {
      const rows = await executor
        .select({
          id: serviceCategories.id,
          name: serviceCategories.name,
          iconUrl: serviceCategories.iconUrl,
          serviceCount,
          orderCount,
          firstServiceId: activeServiceStats.firstServiceId,
        })
        .from(serviceCategories)
        .leftJoin(
          activeServiceStats,
          eq(activeServiceStats.categoryId, serviceCategories.id),
        )
        .leftJoin(
          completedOrderStats,
          eq(completedOrderStats.categoryId, serviceCategories.id),
        )
        .where(
          and(
            eq(serviceCategories.resource, 'services'),
            eq(serviceCategories.isActive, true),
          ),
        )
        .orderBy(
          desc(orderCount),
          desc(serviceCount),
          asc(serviceCategories.name),
        )
        .limit(limit);

      return rows.map((row) => ({
        id: String(row.id),
        name: String(row.name),
        iconUrl: row.iconUrl ?? null,
        serviceCount: Number(row.serviceCount ?? 0),
        orderCount: Number(row.orderCount ?? 0),
        firstServiceId:
          row.firstServiceId === null ? null : String(row.firstServiceId),
      }));
    },
  };
}
