import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'mysql2/promise';
import { desc, eq, inArray, sql } from 'drizzle-orm';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

const enabled = process.env.RUN_DB_TESTS === '1';
const suite = enabled ? describe : describe.skip;

type Repo = typeof import('../src/repositories/notification.repository.js');
type DbConfig = typeof import('../src/config/database.js');
type UsersModel = typeof import('../src/models/users.js');
type BookingsModel = typeof import('../src/models/bookings.js');
type AddressesModel = typeof import('../src/models/addresses.js');
type ServicesModel = typeof import('../src/models/services.js');
type ServiceCategoriesModel = typeof import('../src/models/service-categories.js');
type PromosModel = typeof import('../src/models/promos.js');
type NotificationsModel = typeof import('../src/models/notifications.js');

const stamp = Date.now();
const DAY = 24 * 60 * 60 * 1000;

suite('notification repository QA (RUN_DB_TESTS=1)', () => {
  let pool: Pool;
  let closeDatabase: (() => Promise<void>) | null = null;
  let repo: Repo;
  let db: DbConfig['db'];
  let users: UsersModel['users'];
  let bookings: BookingsModel['bookings'];
  let addresses: AddressesModel['addresses'];
  let services: ServicesModel['services'];
  let serviceCategories: ServiceCategoriesModel['serviceCategories'];
  let promos: PromosModel['promos'];
  let notifications: NotificationsModel['notifications'];

  let userA = 0;
  let userB = 0;
  let categoryId = 0;
  let serviceId = 0;
  let addressId = 0;
  let bookingId = 0;
  let promoActiveNull = 0;
  let promoActiveQuota = 0;
  let promoExpired = 0;
  let promoFuture = 0;
  let promoInactive = 0;
  let promoDepleted = 0;

  async function insertNotification(
    values: typeof notifications.$inferInsert,
  ): Promise<number> {
    const [result] = await db.insert(notifications).values(values);
    return Number(result.insertId);
  }

  async function rowById(id: number) {
    const rows = await db.select().from(notifications).where(eq(notifications.id, id)).limit(1);
    return rows[0];
  }

  beforeAll(async () => {
    readQaConfig();
    const poolModule = await import('../src/lib/db.js');
    const databaseModule = await import('../src/config/database.js');
    pool = poolModule.pool;
    db = databaseModule.db;
    closeDatabase = databaseModule.closeDatabase;
    await assertQaInstance(pool);

    repo = await import('../src/repositories/notification.repository.js');
    users = (await import('../src/models/users.js')).users;
    bookings = (await import('../src/models/bookings.js')).bookings;
    addresses = (await import('../src/models/addresses.js')).addresses;
    services = (await import('../src/models/services.js')).services;
    serviceCategories = (await import('../src/models/service-categories.js')).serviceCategories;
    promos = (await import('../src/models/promos.js')).promos;
    notifications = (await import('../src/models/notifications.js')).notifications;

    const [a] = await db.insert(users).values({
      name: 'qa-notif-a',
      email: `qa-notif-a-${stamp}@example.invalid`,
      passwordHash: 'x',
      role: 'customer',
      isActive: true,
    });
    userA = Number(a.insertId);
    const [b] = await db.insert(users).values({
      name: 'qa-notif-b',
      email: `qa-notif-b-${stamp}@example.invalid`,
      passwordHash: 'x',
      role: 'customer',
      isActive: true,
    });
    userB = Number(b.insertId);

    const [category] = await db.insert(serviceCategories).values({
      name: `QA Notif ${stamp}`,
      resource: 'services',
      isActive: true,
    });
    categoryId = Number(category.insertId);
    const [service] = await db.insert(services).values({
      categoryId,
      name: `QA Service ${stamp}`,
      slug: `qa-service-${stamp}`,
      price: '10000.00',
      durationMinutes: 60,
      isActive: true,
    });
    serviceId = Number(service.insertId);
    const [address] = await db.insert(addresses).values({
      userId: userA,
      label: 'QA',
      recipientName: 'QA Notif',
      recipientPhone: '080000000000',
      streetAddress: 'JL QA',
    });
    addressId = Number(address.insertId);
    const [booking] = await db.insert(bookings).values({
      bookingCode: `QA${stamp}`,
      customerId: userA,
      serviceId,
      addressId,
      scheduledDate: new Date('2026-11-20T00:00:00.000Z'),
      scheduledStartTime: '09:00:00',
      serviceDurationMinutes: 60,
      servicePrice: '10000.00',
      totalAmount: '10000.00',
    });
    bookingId = Number(booking.insertId);

    const now = Date.now();
    async function insertPromo(values: {
      code: string;
      name: string;
      quota: number | null;
      usedCount: number;
      startsAt: Date;
      endsAt: Date;
      isActive: boolean;
    }): Promise<number> {
      const [result] = await db.insert(promos).values({
        code: values.code,
        name: values.name,
        discountType: 'percentage',
        discountValue: '20.00',
        minimumOrder: '0.00',
        quota: values.quota,
        usedCount: values.usedCount,
        startsAt: values.startsAt,
        endsAt: values.endsAt,
        isActive: values.isActive,
        scope: 'all',
        serviceIds: '[]',
        perCustomerLimit: 1,
        stackable: false,
      });
      return Number(result.insertId);
    }

    promoActiveNull = await insertPromo({
      code: `QA-AKTIF-NULL-${stamp}`,
      name: 'QA Promo Aktif Null',
      quota: null,
      usedCount: 0,
      startsAt: new Date(now - DAY),
      endsAt: new Date(now + DAY),
      isActive: true,
    });
    promoActiveQuota = await insertPromo({
      code: `QA-AKTIF-QUOTA-${stamp}`,
      name: 'QA Promo Aktif Kuota',
      quota: 10,
      usedCount: 2,
      startsAt: new Date(now - DAY),
      endsAt: new Date(now + DAY),
      isActive: true,
    });
    promoExpired = await insertPromo({
      code: `QA-EXPIRED-${stamp}`,
      name: 'QA Promo Expired',
      quota: null,
      usedCount: 0,
      startsAt: new Date(now - 10 * DAY),
      endsAt: new Date(now - DAY),
      isActive: true,
    });
    promoFuture = await insertPromo({
      code: `QA-FUTURE-${stamp}`,
      name: 'QA Promo Future',
      quota: null,
      usedCount: 0,
      startsAt: new Date(now + DAY),
      endsAt: new Date(now + 2 * DAY),
      isActive: true,
    });
    promoInactive = await insertPromo({
      code: `QA-INACTIVE-${stamp}`,
      name: 'QA Promo Inactive',
      quota: null,
      usedCount: 0,
      startsAt: new Date(now - DAY),
      endsAt: new Date(now + DAY),
      isActive: false,
    });
    promoDepleted = await insertPromo({
      code: `QA-DEPLETED-${stamp}`,
      name: 'QA Promo Depleted',
      quota: 1,
      usedCount: 1,
      startsAt: new Date(now - DAY),
      endsAt: new Date(now + DAY),
      isActive: true,
    });
  });

  afterAll(async () => {
    try {
      if (db) {
        if (userA && userB) {
          await db.delete(notifications).where(
            inArray(notifications.recipientUserId, [userA, userB]),
          );
        }
        if (bookingId) await db.delete(bookings).where(eq(bookings.id, bookingId));
        if (addressId) await db.delete(addresses).where(eq(addresses.id, addressId));
        if (serviceId) await db.delete(services).where(eq(services.id, serviceId));
        if (categoryId) {
          await db.delete(serviceCategories).where(eq(serviceCategories.id, categoryId));
        }
        const promoIds = [
          promoActiveNull,
          promoActiveQuota,
          promoExpired,
          promoFuture,
          promoInactive,
          promoDepleted,
        ].filter(Boolean);
        if (promoIds.length) await db.delete(promos).where(inArray(promos.id, promoIds));
        if (userA && userB) await db.delete(users).where(inArray(users.id, [userA, userB]));
      }
    } finally {
      if (closeDatabase) await closeDatabase();
    }
  });

  it('mengembalikan inbox kosong untuk pelanggan tanpa notifikasi', async () => {
    const [created] = await db.insert(users).values({
      name: 'qa-notif-empty',
      email: `qa-notif-empty-${stamp}@example.invalid`,
      passwordHash: 'x',
      role: 'customer',
      isActive: true,
    });
    const emptyId = Number(created.insertId);
    try {
      expect(await repo.listNotifications(emptyId)).toEqual([]);
      expect(await repo.countUnreadNotifications(emptyId)).toBe(0);
    } finally {
      await db.delete(users).where(eq(users.id, emptyId));
    }
  });

  it('memetakan baris menjadi DTO tepat tujuh kolom', async () => {
    const createdAt = new Date('2026-01-02T03:04:05.000Z');
    const orderId = await insertNotification({
      recipientUserId: userA,
      bookingId,
      type: 'order',
      title: 'QA Order',
      message: 'QA pesan order',
      createdAt,
    });
    const systemId = await insertNotification({
      recipientUserId: userA,
      type: 'system',
      title: 'QA System',
      message: 'QA pesan system',
      createdAt,
    });

    const rows = await repo.listNotifications(userA);
    const order = rows.find((row) => row.id === String(orderId));
    const system = rows.find((row) => row.id === String(systemId));

    expect(order).toEqual({
      id: String(orderId),
      type: 'order',
      title: 'QA Order',
      message: 'QA pesan order',
      isRead: false,
      createdAt: createdAt.toISOString(),
      bookingId: String(bookingId),
    });
    expect(Object.keys(order ?? {}).sort()).toEqual([
      'bookingId',
      'createdAt',
      'id',
      'isRead',
      'message',
      'title',
      'type',
    ]);
    expect(system?.bookingId).toBeNull();
  });

  it('menyembunyikan promo yang tidak memenuhi aturan visibilitas', async () => {
    const promoRows: Array<[number, string]> = [
      [promoActiveNull, 'QA Promo Null'],
      [promoActiveQuota, 'QA Promo Quota'],
      [promoExpired, 'QA Promo Expired'],
      [promoFuture, 'QA Promo Future'],
      [promoInactive, 'QA Promo Inactive'],
      [promoDepleted, 'QA Promo Depleted'],
    ];
    for (const [promoId, title] of promoRows) {
      await insertNotification({
        recipientUserId: userA,
        promoId,
        type: 'promo',
        title,
        message: 'QA promo',
        createdAt: new Date('2026-01-03T00:00:00.000Z'),
      });
    }
    await insertNotification({
      recipientUserId: userA,
      type: 'promo',
      title: 'QA Promo Tanpa Baris',
      message: 'QA promo',
      createdAt: new Date('2026-01-03T00:00:00.000Z'),
    });

    const titles = (await repo.listNotifications(userA)).map((row) => row.title);
    expect(titles).toContain('QA Promo Null');
    expect(titles).toContain('QA Promo Quota');
    for (const hidden of [
      'QA Promo Expired',
      'QA Promo Future',
      'QA Promo Inactive',
      'QA Promo Depleted',
      'QA Promo Tanpa Baris',
    ]) {
      expect(titles).not.toContain(hidden);
    }
  });

  it('menghitung unread hanya notifikasi terlihat dan turun setelah dibaca', async () => {
    const before = await repo.countUnreadNotifications(userA);
    const target = await insertNotification({
      recipientUserId: userA,
      type: 'system',
      title: 'QA Hitung',
      message: 'QA hitung',
      createdAt: new Date('2026-01-04T00:00:00.000Z'),
    });
    expect(await repo.countUnreadNotifications(userA)).toBe(before + 1);
    expect(await repo.markNotificationRead(userA, target)).toBe(true);
    expect(await repo.countUnreadNotifications(userA)).toBe(before);
  });

  it('mengurutkan createdAt desc lalu id desc, cap 100, count tanpa cap', async () => {
    const same = new Date('2026-01-01T00:00:00.000Z');
    const bulk = Array.from({ length: 105 }, (_, index) => ({
      recipientUserId: userB,
      type: 'system' as const,
      title: `QA Bulk ${index}`,
      message: `QA pesan ${index}`,
      createdAt: same,
    }));
    await db.insert(notifications).values(bulk);
    const lateId = await insertNotification({
      recipientUserId: userB,
      type: 'system',
      title: 'QA Terbaru',
      message: 'QA terbaru',
      createdAt: new Date('2026-01-02T00:00:00.000Z'),
    });

    const rows = await repo.listNotifications(userB);
    expect(rows).toHaveLength(100);
    expect(rows[0]?.id).toBe(String(lateId));
    expect(await repo.countUnreadNotifications(userB)).toBe(106);

    const all = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(eq(notifications.recipientUserId, userB))
      .orderBy(desc(notifications.id));
    const expectedIds = [
      lateId,
      ...all.map((row) => row.id).filter((id) => id !== lateId),
    ]
      .slice(0, 100)
      .map(String);
    expect(rows.map((row) => row.id)).toEqual(expectedIds);
  });

  it('menolak tandai dibaca lintas pemilik dan not found tanpa mengubah baris', async () => {
    const target = await insertNotification({
      recipientUserId: userA,
      type: 'system',
      title: 'QA Milik A',
      message: 'QA milik A',
      createdAt: new Date('2026-01-05T00:00:00.000Z'),
    });
    expect(await repo.markNotificationRead(userB, target)).toBe(false);
    const row = await rowById(target);
    expect(row?.isRead).toBe(false);
    expect(row?.readAt).toBeNull();
    expect(await repo.markNotificationRead(userA, 999999999)).toBe(false);
  });

  it('menandai milik sendiri idempotent dengan readAt terisi', async () => {
    const target = await insertNotification({
      recipientUserId: userA,
      type: 'system',
      title: 'QA Idempotent',
      message: 'QA idempotent',
      createdAt: new Date('2026-01-06T00:00:00.000Z'),
    });
    expect(await repo.markNotificationRead(userA, target)).toBe(true);
    const first = await rowById(target);
    expect(first?.isRead).toBe(true);
    expect(first?.readAt).not.toBeNull();
    expect(await repo.markNotificationRead(userA, target)).toBe(true);
    const second = await rowById(target);
    expect(second?.isRead).toBe(true);
    expect(second?.readAt).not.toBeNull();
  });

  it('memakai jam database untuk readAt, bukan jam aplikasi', async () => {
    const target = await insertNotification({
      recipientUserId: userA,
      type: 'system',
      title: 'QA Jam DB',
      message: 'QA jam DB',
      createdAt: new Date('2026-01-07T00:00:00.000Z'),
    });
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2001-01-01T00:00:00.000Z'));
      expect(await repo.markNotificationRead(userA, target)).toBe(true);
      const rows = await db
        .select({
          skew: sql<number>`ABS(TIMESTAMPDIFF(SECOND, ${notifications.readAt}, NOW()))`,
        })
        .from(notifications)
        .where(eq(notifications.id, target))
        .limit(1);
      expect(Number(rows[0]?.skew ?? 999_999)).toBeLessThanOrEqual(30);
    } finally {
      vi.useRealTimers();
    }
  });
});
