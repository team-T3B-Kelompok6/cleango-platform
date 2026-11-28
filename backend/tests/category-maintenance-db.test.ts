import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'mysql2/promise';
import { eq, inArray, sql } from 'drizzle-orm';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

const stamp = Date.now();
const suite = describe.skipIf(process.env.RUN_DB_TESTS !== '1');

function uniq(tag: string): string {
  return `qa-maint-${tag}-${stamp}-${Math.random().toString(36).slice(2, 8)}`;
}

type MaintenanceService = typeof import('../src/services/category-maintenance.service.js');
type DatabaseModule = typeof import('../src/config/database.js');
type UsersModel = typeof import('../src/models/users.js');
type AddressesModel = typeof import('../src/models/addresses.js');
type ServicesModel = typeof import('../src/models/services.js');
type ServiceCategoriesModel = typeof import('../src/models/service-categories.js');
type BookingsModel = typeof import('../src/models/bookings.js');

suite('category maintenance QA (RUN_DB_TESTS=1)', () => {
  let database: DatabaseModule['database'];
  let db: DatabaseModule['db'];
  let service: MaintenanceService;
  let users: UsersModel['users'];
  let addresses: AddressesModel['addresses'];
  let services: ServicesModel['services'];
  let serviceCategories: ServiceCategoriesModel['serviceCategories'];
  let bookings: BookingsModel['bookings'];
  let closeDatabase: (() => Promise<void>) | null = null;
  let qaVerified = false;

  const categoryIds: number[] = [];
  const serviceIds: number[] = [];
  const bookingIds: number[] = [];
  const addressIds: number[] = [];
  const userIds: number[] = [];

  function trackCategory(id: number): number {
    const value = Number(id);
    categoryIds.push(value);
    return value;
  }

  function trackService(id: number): number {
    const value = Number(id);
    serviceIds.push(value);
    return value;
  }

  function trackBooking(id: number): number {
    const value = Number(id);
    bookingIds.push(value);
    return value;
  }

  function trackAddress(id: number): number {
    const value = Number(id);
    addressIds.push(value);
    return value;
  }

  function trackUser(id: number): number {
    const value = Number(id);
    userIds.push(value);
    return value;
  }

  beforeAll(async () => {
    // Env QA divalidasi dulu; import runtime baru setelah lolos.
    readQaConfig();

    const databaseModule = await import('../src/config/database.js');
    const usersModule = await import('../src/models/users.js');
    const addressesModule = await import('../src/models/addresses.js');
    const servicesModule = await import('../src/models/services.js');
    const serviceCategoriesModule = await import(
      '../src/models/service-categories.js'
    );
    const bookingsModule = await import('../src/models/bookings.js');

    database = databaseModule.database;
    db = databaseModule.db;
    users = usersModule.users;
    addresses = addressesModule.addresses;
    services = servicesModule.services;
    serviceCategories = serviceCategoriesModule.serviceCategories;
    bookings = bookingsModule.bookings;
    closeDatabase = databaseModule.closeDatabase;

    // Satu koneksi yang sama membuktikan instance QA; DML baru sah setelah ini.
    await assertQaInstance(database.$client as Pool);
    qaVerified = true;

    service = await import('../src/services/category-maintenance.service.js');
  });

  afterAll(async () => {
    try {
      if (qaVerified && db) {
        // Urutan FK: booking -> services -> kategori -> address -> user.
        // Hanya ID fixture milik suite; seed lain tidak disentuh.
        if (bookingIds.length > 0)
          await db.delete(bookings).where(inArray(bookings.id, bookingIds));
        if (serviceIds.length > 0)
          await db.delete(services).where(inArray(services.id, serviceIds));
        if (categoryIds.length > 0)
          await db
            .delete(serviceCategories)
            .where(inArray(serviceCategories.id, categoryIds));
        if (addressIds.length > 0)
          await db.delete(addresses).where(inArray(addresses.id, addressIds));
        if (userIds.length > 0)
          await db.delete(users).where(inArray(users.id, userIds));
      }
    } finally {
      if (closeDatabase) await closeDatabase();
    }
  });

  async function makeCategory(
    name: string,
    resource: 'services' | 'faqs' = 'services',
    isActive = true,
  ): Promise<number> {
    const [result] = await db.insert(serviceCategories).values({
      name,
      resource,
      description: null,
      iconUrl: null,
      isActive,
    });
    return trackCategory(Number(result.insertId));
  }

  async function makeService(
    categoryId: number,
    name: string,
    isActive = true,
  ): Promise<number> {
    const [result] = await db.insert(services).values({
      categoryId,
      name,
      slug: uniq('svc'),
      description: null,
      price: '1000.00',
      durationMinutes: 60,
      durationLabel: null,
      imageUrl: null,
      isActive,
    });
    return trackService(Number(result.insertId));
  }

  async function makeBooking(
    serviceId: number,
    status: 'cancelled' | 'completed' = 'completed',
  ): Promise<number> {
    const [serviceRow] = await db
      .select({ durationMinutes: services.durationMinutes })
      .from(services)
      .where(eq(services.id, serviceId));

    const [userResult] = await db.insert(users).values({
      name: 'qa-maint',
      email: `${uniq('user')}@test.local`,
      passwordHash: 'x',
      role: 'customer',
    });
    const userId = trackUser(Number(userResult.insertId));

    const [addressResult] = await db.insert(addresses).values({
      userId,
      label: 'QA',
      recipientName: 'QA',
      recipientPhone: '081200000000',
      streetAddress: 'Jl. QA 1',
      isPrimary: true,
    });
    const addressId = trackAddress(Number(addressResult.insertId));

    const [bookingResult] = await db.insert(bookings).values({
      bookingCode: uniq('bk'),
      customerId: userId,
      serviceId,
      addressId,
      scheduledDate: new Date('2026-01-01T00:00:00Z'),
      scheduledStartTime: '10:00:00',
      servicePrice: '1000.00',
      serviceDurationMinutes: serviceRow?.durationMinutes ?? 0,
      totalAmount: '1000.00',
      status,
    });
    return trackBooking(Number(bookingResult.insertId));
  }

  async function countCategory(categoryId: number): Promise<number> {
    const rows = await db
      .select({ total: sql<number>`COUNT(*)` })
      .from(serviceCategories)
      .where(eq(serviceCategories.id, categoryId));
    return Number(rows[0]?.total ?? 0);
  }

  async function countService(serviceId: number): Promise<number> {
    const rows = await db
      .select({ total: sql<number>`COUNT(*)` })
      .from(services)
      .where(eq(services.id, serviceId));
    return Number(rows[0]?.total ?? 0);
  }

  it('kategori tanpa layanan bisa dihapus', async () => {
    const categoryId = await makeCategory(uniq('empty'));

    expect(await service.deleteResourceCategoryById(categoryId, {})).toBe('deleted');
    expect(await countCategory(categoryId)).toBe(0);
  });

  it('layanan tanpa deleteServices diblokir, termasuk layanan nonaktif', async () => {
    const categoryId = await makeCategory(uniq('blocked'));
    const active = await makeService(categoryId, uniq('active'), true);
    const inactive = await makeService(categoryId, uniq('inactive'), false);

    expect(
      await service.deleteResourceCategoryById(categoryId, {
        deleteServices: false,
      }),
    ).toBe('in_use_by_services');

    // Tidak ada yang terhapus.
    expect(await countCategory(categoryId)).toBe(1);
    expect(await countService(active)).toBe(1);
    expect(await countService(inactive)).toBe(1);
  });

  it('booking cancelled AKTUAL memblokir penghapusan layanan', async () => {
    const categoryId = await makeCategory(uniq('booked'));
    const serviceId = await makeService(categoryId, uniq('booked-svc'), true);
    await makeBooking(serviceId, 'cancelled');

    expect(
      await service.deleteResourceCategoryById(categoryId, { deleteServices: true }),
    ).toBe('in_use_by_orders');

    // Kategori dan layanan masih utuh; tidak ada penghapusan.
    expect(await countCategory(categoryId)).toBe(1);
    expect(await countService(serviceId)).toBe(1);
  });

  it('layanan tanpa booking dihapus saat opsi true, lalu kategori hilang', async () => {
    const categoryId = await makeCategory(uniq('purge'));
    const active = await makeService(categoryId, uniq('purge-active'), true);
    const inactive = await makeService(categoryId, uniq('purge-inactive'), false);

    expect(
      await service.deleteResourceCategoryById(categoryId, { deleteServices: true }),
    ).toBe('deleted');

    expect(await countService(active)).toBe(0);
    expect(await countService(inactive)).toBe(0);
    expect(await countCategory(categoryId)).toBe(0);
  });

  it('kategori tidak ditemukan menghasilkan not_found', async () => {
    expect(await service.deleteResourceCategoryById(999_999_999, {})).toBe(
      'not_found',
    );
  });

  it('ranking: orderCount semua layanan, serviceCount/firstServiceId hanya aktif', async () => {
    const catA = await makeCategory('qa-rank-a');
    const a1 = await makeService(catA, uniq('rank-a1'), true);
    const a2 = await makeService(catA, uniq('rank-a2'), true);
    await makeBooking(a1, 'completed');

    const catB = await makeCategory('qa-rank-b');
    const b1 = await makeService(catB, uniq('rank-b1'), true);
    await makeBooking(b1, 'completed');
    await makeBooking(b1, 'completed');

    // Layanan nonaktif tetap menghitung orderCount, tapi bukan serviceCount.
    const catC = await makeCategory('qa-rank-c');
    const c1 = await makeService(catC, uniq('rank-c1'), false);
    await makeBooking(c1, 'completed');

    const catD = await makeCategory('qa-rank-d');
    const d1 = await makeService(catD, uniq('rank-d1'), true);
    // Booking cancelled tidak dihitung orderCount.
    await makeBooking(d1, 'cancelled');
    const catE = await makeCategory('qa-rank-e');
    await makeService(catE, uniq('rank-e1'), true);

    // Filter: resource faqs dan kategori nonaktif tidak muncul.
    const faqCategoryId = await makeCategory('qa-rank-faq', 'faqs', true);
    const inactiveCategoryId = await makeCategory(
      'qa-rank-inactive',
      'services',
      false,
    );

    const rows = await service.listPopularServiceCategories(50);
    const fixtureIds = [catA, catB, catC, catD, catE];
    const ours = rows.filter((row) => fixtureIds.includes(Number(row.id)));
    expect(ours.map((row) => row.name)).toEqual([
      'qa-rank-b',
      'qa-rank-a',
      'qa-rank-c',
      'qa-rank-d',
      'qa-rank-e',
    ]);

    expect(rows.some((row) => Number(row.id) === faqCategoryId)).toBe(false);
    expect(rows.some((row) => Number(row.id) === inactiveCategoryId)).toBe(
      false,
    );

    const rankA = ours.find((row) => row.name === 'qa-rank-a')!;
    expect(rankA.orderCount).toBe(1);
    expect(rankA.serviceCount).toBe(2);
    expect(Number(rankA.firstServiceId)).toBe(Math.min(a1, a2));

    const rankC = ours.find((row) => row.name === 'qa-rank-c')!;
    expect(rankC.orderCount).toBe(1);
    expect(rankC.serviceCount).toBe(0);
    expect(rankC.firstServiceId).toBeNull();

    const rankD = ours.find((row) => row.name === 'qa-rank-d')!;
    expect(rankD.orderCount).toBe(0);
    expect(rankD.serviceCount).toBe(1);
    expect(rankD.firstServiceId).not.toBeNull();
  });

  it('limit: clamp atas 50, default 8, minimum 1, truncasi pecahan', async () => {
    for (let index = 0; index < 51; index += 1) {
      await makeCategory(`qa-limit-${String(index).padStart(2, '0')}`);
    }

    expect(await service.listPopularServiceCategories(999)).toHaveLength(50);
    expect(await service.listPopularServiceCategories(2)).toHaveLength(2);
    expect(await service.listPopularServiceCategories(2.9)).toHaveLength(2);
    expect(await service.listPopularServiceCategories(-5)).toHaveLength(1);
    expect(await service.listPopularServiceCategories(0)).toHaveLength(8);
    expect(await service.listPopularServiceCategories(Number.NaN)).toHaveLength(8);
  });
});
