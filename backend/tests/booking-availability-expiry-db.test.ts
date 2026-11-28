import { randomUUID } from 'node:crypto';
import type { Pool } from 'mysql2/promise';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

const stamp = Date.now();
const suite = describe.skipIf(process.env.RUN_DB_TESTS !== '1');

function uniq(tag: string): string {
  return `qa-exp-${tag}-${stamp}-${randomUUID().slice(0, 8)}`;
}

// booking_code varchar(32): UUID tanpa hubung, tepat 32 karakter.
function bookingCode(): string {
  return randomUUID().replaceAll('-', '');
}

type DatabaseModule = typeof import('../src/config/database.js');
type UsersModel = typeof import('../src/models/users.js');
type AddressesModel = typeof import('../src/models/addresses.js');
type CategoriesModel = typeof import('../src/models/service-categories.js');
type ServicesModel = typeof import('../src/models/services.js');
type BookingsModel = typeof import('../src/models/bookings.js');
type PaymentsModel = typeof import('../src/models/payments.js');
type PromosModel = typeof import('../src/models/promos.js');
type PromoUsagesModel = typeof import('../src/models/promo-usages.js');
type RepositoryModule =
  typeof import('../src/repositories/booking-availability.repository.js');
type ServiceModule = typeof import('../src/services/booking-availability.service.js');
type BindModule = typeof import('../src/db/bind-existing.js');

type BookingStatus =
  | 'awaiting_payment'
  | 'confirmed'
  | 'cancelled'
  | 'rescheduled';

type PaymentStatus = 'pending' | 'paid' | 'failed';
type PromoUsageStatus = 'reserved' | 'redeemed' | 'released';

suite('booking availability expiry database', () => {
  let database: DatabaseModule['database'];
  let users: UsersModel['users'];
  let addresses: AddressesModel['addresses'];
  let categories: CategoriesModel['serviceCategories'];
  let services: ServicesModel['services'];
  let bookings: BookingsModel['bookings'];
  let payments: PaymentsModel['payments'];
  let promos: PromosModel['promos'];
  let promoUsages: PromoUsagesModel['promoUsages'];
  let createRepository: RepositoryModule['createBookingAvailabilityRepository'];
  let createService: ServiceModule['createBookingAvailabilityService'];
  let bindExistingDatabase: BindModule['bindExistingDatabase'];
  let closeDatabase: DatabaseModule['closeDatabase'] | undefined;
  let pool: Pool;
  let qaVerified = false;

  const userIds: number[] = [];
  const addressIds: number[] = [];
  const categoryIds: number[] = [];
  const serviceIds: number[] = [];
  const promoIds: number[] = [];
  const bookingIds: number[] = [];

  beforeAll(async () => {
    // Env QA divalidasi dulu; import runtime baru dilakukan setelah lolos.
    readQaConfig();

    const databaseModule = await import('../src/config/database.js');
    const usersModule = await import('../src/models/users.js');
    const addressesModule = await import('../src/models/addresses.js');
    const categoriesModule = await import('../src/models/service-categories.js');
    const servicesModule = await import('../src/models/services.js');
    const bookingsModule = await import('../src/models/bookings.js');
    const paymentsModule = await import('../src/models/payments.js');
    const promosModule = await import('../src/models/promos.js');
    const promoUsagesModule = await import('../src/models/promo-usages.js');
    const repositoryModule = await import(
      '../src/repositories/booking-availability.repository.js'
    );
    const serviceModule = await import('../src/services/booking-availability.service.js');
    const bindModule = await import('../src/db/bind-existing.js');

    database = databaseModule.database;
    users = usersModule.users;
    addresses = addressesModule.addresses;
    categories = categoriesModule.serviceCategories;
    services = servicesModule.services;
    bookings = bookingsModule.bookings;
    payments = paymentsModule.payments;
    promos = promosModule.promos;
    promoUsages = promoUsagesModule.promoUsages;
    createRepository = repositoryModule.createBookingAvailabilityRepository;
    createService = serviceModule.createBookingAvailabilityService;
    bindExistingDatabase = bindModule.bindExistingDatabase;
    closeDatabase = databaseModule.closeDatabase;

    pool = database.$client as Pool;
    await assertQaInstance(pool);
    qaVerified = true;
  });

  afterAll(async () => {
    try {
      if (qaVerified && database) {
        // Urutan FK: payment dan promo_usage dahulu, lalu booking dan promo.
        if (bookingIds.length > 0) {
          await database.delete(payments).where(inArray(payments.bookingId, bookingIds));
          await database.delete(promoUsages).where(inArray(promoUsages.bookingId, bookingIds));
          await database.delete(bookings).where(inArray(bookings.id, bookingIds));
        }
        if (promoIds.length > 0) {
          await database.delete(promos).where(inArray(promos.id, promoIds));
        }
        if (serviceIds.length > 0) {
          await database.delete(services).where(inArray(services.id, serviceIds));
        }
        if (categoryIds.length > 0) {
          await database.delete(categories).where(inArray(categories.id, categoryIds));
        }
        if (addressIds.length > 0) {
          await database.delete(addresses).where(inArray(addresses.id, addressIds));
        }
        if (userIds.length > 0) {
          await database.delete(users).where(inArray(users.id, userIds));
        }
      }
    } finally {
      if (closeDatabase) await closeDatabase();
    }
  });

  async function createCustomer(tag: string): Promise<number> {
    const [result] = await database.insert(users).values({
      name: `Pelanggan Expiry QA ${tag}`,
      email: uniq('email') + '@example.invalid',
      passwordHash: 'hash-qa',
      phone: null,
      avatarUrl: null,
    });
    const id = Number(result.insertId);
    userIds.push(id);
    return id;
  }

  async function createAddress(userId: number): Promise<number> {
    const [result] = await database.insert(addresses).values({
      userId,
      label: 'Rumah QA',
      recipientName: 'Pelanggan QA',
      recipientPhone: '081200000000',
      streetAddress: 'Jl. QA No. 1',
      isPrimary: true,
    });
    const id = Number(result.insertId);
    addressIds.push(id);
    return id;
  }

  async function createCategory(tag: string): Promise<number> {
    const [result] = await database.insert(categories).values({
      name: uniq('cat'),
      resource: 'services',
      description: null,
      iconUrl: null,
      isActive: true,
    });
    const id = Number(result.insertId);
    categoryIds.push(id);
    return id;
  }

  async function addService(
    categoryId: number,
    tag: string,
    durationMinutes = 60,
  ): Promise<number> {
    const [result] = await database.insert(services).values({
      categoryId,
      name: uniq('svc'),
      slug: uniq('slug'),
      description: null,
      price: '100000',
      durationMinutes,
      imageUrl: null,
      isActive: true,
    });
    const id = Number(result.insertId);
    serviceIds.push(id);
    return id;
  }

  async function createPromo(tag: string, usedCount: number): Promise<number> {
    const [result] = await database.insert(promos).values({
      code: uniq('promo'),
      name: `Promo Expiry QA ${tag}`,
      description: null,
      discountType: 'fixed',
      discountValue: '10000',
      maximumDiscount: null,
      minimumOrder: '0',
      quota: null,
      usedCount,
      startsAt: sql`TIMESTAMPADD(DAY, -1, CURRENT_TIMESTAMP)`,
      endsAt: sql`TIMESTAMPADD(DAY, 1, CURRENT_TIMESTAMP)`,
      isActive: true,
      scope: 'all',
      serviceIds: null,
      perCustomerLimit: 1,
      stackable: false,
      bannerUrl: null,
      deactivatedAt: null,
    });
    const id = Number(result.insertId);
    promoIds.push(id);
    return id;
  }

  async function createBooking(options: {
    customerId: number;
    serviceId: number;
    addressId: number;
    promoId?: number | null;
    date: string;
    startTime: string;
    status: BookingStatus;
    durationMinutes: number;
    price: string;
    holdMinutes: number | null;
  }): Promise<number> {
    const [result] = await database.insert(bookings).values({
      bookingCode: bookingCode(),
      customerId: options.customerId,
      serviceId: options.serviceId,
      addressId: options.addressId,
      promoId: options.promoId ?? null,
      scheduledDate: sql`${options.date}`,
      scheduledStartTime: options.startTime,
      servicePrice: options.price,
      serviceDurationMinutes: options.durationMinutes,
      platformFee: '0',
      discountAmount: '0',
      totalAmount: options.price,
      status: options.status,
      holdUntil:
        options.holdMinutes === null
          ? null
          : sql`TIMESTAMPADD(MINUTE, ${options.holdMinutes}, CURRENT_TIMESTAMP)`,
      cancellationReason: null,
      completedAt: null,
    });
    const id = Number(result.insertId);
    bookingIds.push(id);
    return id;
  }

  async function addPayment(
    bookingId: number,
    status: PaymentStatus,
    amount = '150000',
  ): Promise<void> {
    await database.insert(payments).values({
      bookingId,
      method: 'qris',
      amount,
      status,
      gatewayReference: null,
      paidAt: status === 'paid' ? sql`CURRENT_TIMESTAMP` : null,
      failedReason: status === 'failed' ? 'QA gagal' : null,
    });
  }

  async function addPromoUsage(
    promoId: number,
    bookingId: number,
    userId: number,
    status: PromoUsageStatus,
  ): Promise<void> {
    await database.insert(promoUsages).values({
      promoId,
      bookingId,
      userId,
      discountAmount: '10000',
      status,
    });
  }

  async function readBooking(
    id: number,
  ): Promise<{ status: string; cancellationReason: string | null } | undefined> {
    const rows = await database
      .select({ status: bookings.status, cancellationReason: bookings.cancellationReason })
      .from(bookings)
      .where(eq(bookings.id, id))
      .limit(1);
    return rows[0];
  }

  async function readPaymentStatus(bookingId: number): Promise<string | undefined> {
    const rows = await database
      .select({ status: payments.status })
      .from(payments)
      .where(eq(payments.bookingId, bookingId))
      .limit(1);
    return rows[0]?.status;
  }

  async function readUsageStatus(bookingId: number): Promise<string | undefined> {
    const rows = await database
      .select({ status: promoUsages.status })
      .from(promoUsages)
      .where(eq(promoUsages.bookingId, bookingId))
      .limit(1);
    return rows[0]?.status;
  }

  async function readUsedCount(promoId: number): Promise<number | undefined> {
    const rows = await database
      .select({ usedCount: promos.usedCount })
      .from(promos)
      .where(eq(promos.id, promoId))
      .limit(1);
    return rows[0] === undefined ? undefined : Number(rows[0].usedCount);
  }

  it('expiry membatalkan hold lewat dan menjaga status, payment, usage, serta used_count', async () => {
    const customer = await createCustomer('expiry');
    const address = await createAddress(customer);
    const category = await createCategory('expiry');
    const serviceId = await addService(category, 'expiry', 90);
    const promoId = await createPromo('expiry', 3);
    const clampPromoId = await createPromo('expiry-clamp', 0);

    // Isolasi: operasi expiry menyapu seluruh DB, jadi pastikan tidak ada hold
    // kedaluwarsa milik seed/tes lain sebelum fixture dibuat.
    expect(await createRepository(database).selectExpiredHoldIds()).toEqual([]);

    const expiredPromoPending = await createBooking({
      customerId: customer,
      serviceId,
      addressId: address,
      promoId,
      date: '2031-05-10',
      startTime: '09:00:00',
      status: 'awaiting_payment',
      durationMinutes: 90,
      price: '150000',
      holdMinutes: -30,
    });
    await addPayment(expiredPromoPending, 'pending');
    await addPromoUsage(promoId, expiredPromoPending, customer, 'reserved');

    const expiredPromoPaid = await createBooking({
      customerId: customer,
      serviceId,
      addressId: address,
      promoId,
      date: '2031-05-10',
      startTime: '10:00:00',
      status: 'awaiting_payment',
      durationMinutes: 90,
      price: '150000',
      holdMinutes: -30,
    });
    await addPayment(expiredPromoPaid, 'paid');
    await addPromoUsage(promoId, expiredPromoPaid, customer, 'redeemed');

    const expiredNoPromoFailed = await createBooking({
      customerId: customer,
      serviceId,
      addressId: address,
      promoId: null,
      date: '2031-05-10',
      startTime: '11:00:00',
      status: 'awaiting_payment',
      durationMinutes: 90,
      price: '120000',
      holdMinutes: -30,
    });
    await addPayment(expiredNoPromoFailed, 'failed');

    const expiredClampPromo = await createBooking({
      customerId: customer,
      serviceId,
      addressId: address,
      promoId: clampPromoId,
      date: '2031-05-10',
      startTime: '11:30:00',
      status: 'awaiting_payment',
      durationMinutes: 90,
      price: '150000',
      holdMinutes: -30,
    });
    await addPayment(expiredClampPromo, 'pending');
    await addPromoUsage(clampPromoId, expiredClampPromo, customer, 'reserved');

    const futurePromoReserved = await createBooking({
      customerId: customer,
      serviceId,
      addressId: address,
      promoId,
      date: '2031-05-10',
      startTime: '12:00:00',
      status: 'awaiting_payment',
      durationMinutes: 90,
      price: '150000',
      holdMinutes: 30,
    });
    await addPayment(futurePromoReserved, 'pending');
    await addPromoUsage(promoId, futurePromoReserved, customer, 'reserved');

    const nullHoldPromoReleased = await createBooking({
      customerId: customer,
      serviceId,
      addressId: address,
      promoId,
      date: '2031-05-10',
      startTime: '13:00:00',
      status: 'awaiting_payment',
      durationMinutes: 90,
      price: '150000',
      holdMinutes: null,
    });
    await addPayment(nullHoldPromoReleased, 'pending');
    await addPromoUsage(promoId, nullHoldPromoReleased, customer, 'released');

    const confirmed = await createBooking({
      customerId: customer,
      serviceId,
      addressId: address,
      promoId: null,
      date: '2031-05-10',
      startTime: '14:00:00',
      status: 'confirmed',
      durationMinutes: 90,
      price: '150000',
      holdMinutes: -30,
    });
    await addPayment(confirmed, 'paid');

    const cancelled = await createBooking({
      customerId: customer,
      serviceId,
      addressId: address,
      promoId: null,
      date: '2031-05-10',
      startTime: '15:00:00',
      status: 'cancelled',
      durationMinutes: 90,
      price: '150000',
      holdMinutes: -30,
    });
    await addPayment(cancelled, 'failed');

    const rescheduled = await createBooking({
      customerId: customer,
      serviceId,
      addressId: address,
      promoId: null,
      date: '2031-05-10',
      startTime: '16:00:00',
      status: 'rescheduled',
      durationMinutes: 90,
      price: '150000',
      holdMinutes: -30,
    });
    await addPayment(rescheduled, 'paid');

    const service = createService(createRepository(database));
    const processed = await service.expireExpiredAwaitingBookings();
    expect(processed).toBe(4);

    expect(await readBooking(expiredPromoPending)).toEqual({
      status: 'cancelled',
      cancellationReason: 'Batas waktu pembayaran habis.',
    });
    expect(await readBooking(expiredPromoPaid)).toEqual({
      status: 'cancelled',
      cancellationReason: 'Batas waktu pembayaran habis.',
    });
    expect(await readBooking(expiredNoPromoFailed)).toEqual({
      status: 'cancelled',
      cancellationReason: 'Batas waktu pembayaran habis.',
    });
    expect(await readBooking(expiredClampPromo)).toEqual({
      status: 'cancelled',
      cancellationReason: 'Batas waktu pembayaran habis.',
    });

    // Guard status: hold future/null dan status lain tidak diproses.
    expect((await readBooking(futurePromoReserved))?.status).toBe('awaiting_payment');
    expect((await readBooking(nullHoldPromoReleased))?.status).toBe('awaiting_payment');
    expect((await readBooking(confirmed))?.status).toBe('confirmed');
    expect((await readBooking(cancelled))?.status).toBe('cancelled');
    expect((await readBooking(cancelled))?.cancellationReason).toBeNull();
    expect((await readBooking(rescheduled))?.status).toBe('rescheduled');

    // Guard payment: hanya pending yang menjadi expired.
    expect(await readPaymentStatus(expiredPromoPending)).toBe('expired');
    expect(await readPaymentStatus(expiredPromoPaid)).toBe('paid');
    expect(await readPaymentStatus(expiredNoPromoFailed)).toBe('failed');
    expect(await readPaymentStatus(expiredClampPromo)).toBe('expired');
    expect(await readPaymentStatus(futurePromoReserved)).toBe('pending');
    expect(await readPaymentStatus(nullHoldPromoReleased)).toBe('pending');
    expect(await readPaymentStatus(confirmed)).toBe('paid');
    expect(await readPaymentStatus(cancelled)).toBe('failed');
    expect(await readPaymentStatus(rescheduled)).toBe('paid');

    // Guard usage: reserved jadi released; redeemed/released tetap.
    expect(await readUsageStatus(expiredPromoPending)).toBe('released');
    expect(await readUsageStatus(expiredPromoPaid)).toBe('redeemed');
    expect(await readUsageStatus(expiredClampPromo)).toBe('released');
    expect(await readUsageStatus(futurePromoReserved)).toBe('reserved');
    expect(await readUsageStatus(nullHoldPromoReleased)).toBe('released');

    // Dua booking promo sama: used_count 3 -> 2 -> 1, bukan clamp.
    expect(await readUsedCount(promoId)).toBe(1);
    // Promo clamp: used_count 0 tetap 0, bukan negatif.
    expect(await readUsedCount(clampPromoId)).toBe(0);

    // Pengulangan sesudah cancelled tidak memproses apa pun.
    expect(await service.expireExpiredAwaitingBookings()).toBe(0);
    expect(await readUsedCount(promoId)).toBe(1);
    expect(await readUsedCount(clampPromoId)).toBe(0);
    expect((await readBooking(expiredPromoPending))?.status).toBe('cancelled');
  });

  it('rollback TX mengembalikan booking, payment, usage, dan used_count', async () => {
    const customer = await createCustomer('tx');
    const address = await createAddress(customer);
    const category = await createCategory('tx');
    const serviceId = await addService(category, 'tx', 60);
    const promoId = await createPromo('tx', 1);

    // Isolasi TX: pastikan tidak ada hold kedaluwarsa lain sebelum fixture dibuat.
    expect(await createRepository(database).selectExpiredHoldIds()).toEqual([]);

    const bookingId = await createBooking({
      customerId: customer,
      serviceId,
      addressId: address,
      promoId,
      date: '2031-05-20',
      startTime: '08:00:00',
      status: 'awaiting_payment',
      durationMinutes: 60,
      price: '120000',
      holdMinutes: -30,
    });
    await addPayment(bookingId, 'pending');
    await addPromoUsage(promoId, bookingId, customer, 'reserved');

    expect((await readBooking(bookingId))?.status).toBe('awaiting_payment');
    expect(await readPaymentStatus(bookingId)).toBe('pending');
    expect(await readUsageStatus(bookingId)).toBe('reserved');
    expect(await readUsedCount(promoId)).toBe(1);

    const connection = await pool.getConnection();
    let txOpen = false;
    let discard = false;
    try {
      await assertQaInstance(connection);
      await connection.beginTransaction();
      txOpen = true;

      const bound = bindExistingDatabase(connection);
      const boundRepo = createRepository(bound);
      const boundService = createService(boundRepo);
      const processed = await boundService.expireExpiredAwaitingBookings();
      expect(processed).toBe(1);

      const txBooking = await bound
        .select({ status: bookings.status, cancellationReason: bookings.cancellationReason })
        .from(bookings)
        .where(eq(bookings.id, bookingId))
        .limit(1);
      expect(txBooking[0]?.status).toBe('cancelled');
      expect(txBooking[0]?.cancellationReason).toBe('Batas waktu pembayaran habis.');

      const txPayment = await bound
        .select({ status: payments.status })
        .from(payments)
        .where(eq(payments.bookingId, bookingId))
        .limit(1);
      expect(txPayment[0]?.status).toBe('expired');

      const txUsage = await bound
        .select({ status: promoUsages.status })
        .from(promoUsages)
        .where(eq(promoUsages.bookingId, bookingId))
        .limit(1);
      expect(txUsage[0]?.status).toBe('released');

      const txPromo = await bound
        .select({ usedCount: promos.usedCount })
        .from(promos)
        .where(eq(promos.id, promoId))
        .limit(1);
      expect(Number(txPromo[0]?.usedCount)).toBe(0);

      await connection.rollback();
      txOpen = false;
    } finally {
      // Assertion yang gagal sebelum rollback tidak boleh meninggalkan TX di pool.
      if (txOpen) {
        try {
          await connection.rollback();
          txOpen = false;
        } catch {
          discard = true;
          connection.destroy();
        }
      }
      if (!discard) connection.release();
    }

    // Koneksi pool melihat nilai sebelum TX.
    expect(await readBooking(bookingId)).toEqual({
      status: 'awaiting_payment',
      cancellationReason: null,
    });
    expect(await readPaymentStatus(bookingId)).toBe('pending');
    expect(await readUsageStatus(bookingId)).toBe('reserved');
    expect(await readUsedCount(promoId)).toBe(1);
  });
});
