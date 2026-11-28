import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'mysql2/promise';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

const enabled = process.env.RUN_DB_TESTS === '1';
const suite = enabled ? describe : describe.skip;

type Service = typeof import('../src/services/admin-notification.service.js');
type DbConfig = typeof import('../src/config/database.js');
type UsersModel = typeof import('../src/models/users.js');
type BookingsModel = typeof import('../src/models/bookings.js');
type AddressesModel = typeof import('../src/models/addresses.js');
type ServicesModel = typeof import('../src/models/services.js');
type CategoriesModel = typeof import('../src/models/service-categories.js');
type ReceiptsModel = typeof import('../src/models/admin-notification-receipts.js');

const stamp = Date.now();

suite('admin notification receipt QA (RUN_DB_TESTS=1)', () => {
  let pool: Pool;
  let closeDatabase: (() => Promise<void>) | null = null;
  let service: Service;
  let db: DbConfig['db'];
  let users: UsersModel['users'];
  let bookings: BookingsModel['bookings'];
  let addresses: AddressesModel['addresses'];
  let services: ServicesModel['services'];
  let serviceCategories: CategoriesModel['serviceCategories'];
  let receipts: ReceiptsModel['adminNotificationReceipts'];

  let adminId = 0;
  let customerId = 0;
  let categoryId = 0;
  let serviceId = 0;
  let addressId = 0;
  let bookingIds: number[] = [];

  async function readOwnReceipts() {
    return db
      .select({
        bookingId: receipts.bookingId,
        readAt: receipts.readAt,
      })
      .from(receipts)
      .where(
        and(
          eq(receipts.adminId, adminId),
          inArray(receipts.bookingId, bookingIds),
        ),
      );
  }

  function snapshot(rows: Array<{ bookingId: number; readAt: Date }>) {
    return rows
      .map((row) => ({ bookingId: row.bookingId, readAt: row.readAt.getTime() }))
      .sort((a, b) => a.bookingId - b.bookingId);
  }

  beforeAll(async () => {
    readQaConfig();
    const poolModule = await import('../src/lib/db.js');
    const databaseModule = await import('../src/config/database.js');
    pool = poolModule.pool;
    db = databaseModule.db;
    closeDatabase = databaseModule.closeDatabase;
    await assertQaInstance(pool);

    service = await import('../src/services/admin-notification.service.js');
    users = (await import('../src/models/users.js')).users;
    bookings = (await import('../src/models/bookings.js')).bookings;
    addresses = (await import('../src/models/addresses.js')).addresses;
    services = (await import('../src/models/services.js')).services;
    serviceCategories = (await import('../src/models/service-categories.js')).serviceCategories;
    receipts = (await import('../src/models/admin-notification-receipts.js'))
      .adminNotificationReceipts;

    // Seed admin QA hanya dibaca; akun fixture tidak dibuat ulang.
    const adminRows = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.email, 'admin@cleango.id'), eq(users.role, 'admin')))
      .limit(1);
    adminId = adminRows[0]?.id ?? 0;
    if (!adminId) throw new Error('seed admin QA admin@cleango.id tidak ditemukan');

    const [customer] = await db.insert(users).values({
      name: 'qa-admin-notif',
      email: `qa-admin-notif-${stamp}@example.invalid`,
      passwordHash: 'x',
      role: 'customer',
      isActive: true,
    });
    customerId = Number(customer.insertId);

    const [category] = await db.insert(serviceCategories).values({
      name: `QA Admin Notif ${stamp}`,
      resource: 'services',
      isActive: true,
    });
    categoryId = Number(category.insertId);

    const [serviceRow] = await db.insert(services).values({
      categoryId,
      name: `QA Admin Notif Service ${stamp}`,
      slug: `qa-admin-notif-service-${stamp}`,
      price: '10000.00',
      durationMinutes: 60,
      isActive: true,
    });
    serviceId = Number(serviceRow.insertId);

    const [address] = await db.insert(addresses).values({
      userId: customerId,
      label: 'QA',
      recipientName: 'QA Admin Notif',
      recipientPhone: '080000000001',
      streetAddress: 'JL QA Admin Notif',
    });
    addressId = Number(address.insertId);

    for (let index = 0; index < 9; index += 1) {
      const [booking] = await db.insert(bookings).values({
        // varchar(32): UUID tanpa tanda hubung tepat 32 karakter.
        bookingCode: randomUUID().replace(/-/g, ''),
        customerId,
        serviceId,
        addressId,
        scheduledDate: new Date('2026-11-20T00:00:00.000Z'),
        scheduledStartTime: '09:00:00',
        serviceDurationMinutes: 60,
        servicePrice: '10000.00',
        totalAmount: '10000.00',
      });
      bookingIds.push(Number(booking.insertId));
    }
  });

  afterAll(async () => {
    try {
      if (db) {
        if (adminId && bookingIds.length) {
          await db
            .delete(receipts)
            .where(
              and(
                eq(receipts.adminId, adminId),
                inArray(receipts.bookingId, bookingIds),
              ),
            );
        }
        if (bookingIds.length) {
          await db.delete(bookings).where(inArray(bookings.id, bookingIds));
        }
        if (addressId) await db.delete(addresses).where(eq(addresses.id, addressId));
        if (serviceId) await db.delete(services).where(eq(services.id, serviceId));
        if (categoryId) {
          await db.delete(serviceCategories).where(eq(serviceCategories.id, categoryId));
        }
        if (customerId) await db.delete(users).where(eq(users.id, customerId));
      }
    } finally {
      if (closeDatabase) await closeDatabase();
    }
  });

  it('menyimpan receipt dan membacanya kembali sebagai id booking number', async () => {
    const [first, second] = bookingIds;
    expect(typeof first).toBe('number');
    expect(typeof second).toBe('number');

    const affected = await service.markAdminNotificationsRead(adminId, [
      first!,
      second!,
    ]);
    expect(typeof affected).toBe('number');

    const listed = await service.listAdminReadReceipts(adminId);
    expect(listed).toEqual(expect.arrayContaining([first, second]));
    for (const id of listed) expect(typeof id).toBe('number');

    const rows = await readOwnReceipts();
    expect(
      rows.map((row) => row.bookingId).filter((id) => id === first || id === second).sort(),
    ).toEqual([first, second].sort());
  });

  it('idempotent: baris tidak bertambah dan readAt awal tidak berubah', async () => {
    const target = bookingIds[2]!;
    await service.markAdminNotificationsRead(adminId, [target]);
    const insertedRows = (await readOwnReceipts()).filter((row) => row.bookingId === target);
    expect(insertedRows).toHaveLength(1);
    const initialReadAt = insertedRows[0]!.readAt.getTime();

    // Mundurkan HANYA receipt fixture ini 2 jam lewat SQL. Implementasi yang
    // mengisi NOW() pada duplikat akan menggeser waktu dan terlihat di sini.
    await db
      .update(receipts)
      .set({ readAt: sql`TIMESTAMPADD(HOUR, -2, CURRENT_TIMESTAMP)` })
      .where(and(eq(receipts.adminId, adminId), eq(receipts.bookingId, target)));

    const firstRows = (await readOwnReceipts()).filter((row) => row.bookingId === target);
    expect(firstRows).toHaveLength(1);
    const firstReadAt = firstRows[0]!.readAt.getTime();
    // Bukti geseran benar-benar diterapkan sebelum baseline dibaca.
    expect(firstReadAt).toBeLessThanOrEqual(initialReadAt - 60 * 60 * 1000);

    await service.markAdminNotificationsRead(adminId, [target]);
    const secondRows = (await readOwnReceipts()).filter((row) => row.bookingId === target);
    expect(secondRows).toHaveLength(1);
    expect(secondRows[0]!.readAt.getTime()).toBe(firstReadAt);
  });

  it('memotong ke delapan receipt setelah semua id valid', async () => {
    const ids = bookingIds.slice(0, 9);
    await service.markAdminNotificationsRead(adminId, ids);
    const stored = new Set(
      (await readOwnReceipts()).map((row) => row.bookingId),
    );
    expect(ids.slice(0, 8).every((id) => stored.has(id))).toBe(true);
    expect(stored.has(ids[8]!)).toBe(false);
  });

  it('menolak seluruh batch bila elemen ke-9 invalid tanpa menulis apa pun', async () => {
    const ninth = bookingIds[8]!;
    // bookingIds[8] belum punya receipt: elemen pertama. Tujuh valid lain
    // menyusul, -1 di posisi kesembilan. Bila slice-8 dieksekusi lebih dulu,
    // receipt baru akan muncul dan snapshot berubah.
    const ids = [ninth, ...bookingIds.slice(1, 8), -1];
    expect(ids).toHaveLength(9);
    expect(ids[8]).toBe(-1);

    const before = snapshot(await readOwnReceipts());

    await expect(
      service.markAdminNotificationsRead(adminId, ids),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: 'INVALID_BOOKING_IDS',
    });

    const after = snapshot(await readOwnReceipts());
    expect(after).toEqual(before);
    expect(after.some((row) => row.bookingId === ninth)).toBe(false);

    await expect(
      service.markAdminNotificationsRead(adminId, null as unknown as number[]),
    ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_BOOKING_IDS' });
  });

  it('mengembalikan 0 untuk daftar kosong tanpa error', async () => {
    expect(await service.markAdminNotificationsRead(adminId, [])).toBe(0);
  });

  it('list hanya membaca receipt adminId itu', async () => {
    const mine = await service.listAdminReadReceipts(adminId);
    expect(mine.length).toBeGreaterThan(0);
    const otherAdmin = 2_147_483_000;
    expect(await service.listAdminReadReceipts(otherAdmin)).toEqual([]);
  });
});
