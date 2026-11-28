import { randomUUID } from 'node:crypto';
import type { Pool } from 'mysql2/promise';
import { inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

const stamp = Date.now();
const suite = describe.skipIf(process.env.RUN_DB_TESTS !== '1');

function uniq(tag: string): string {
  return `qa-avail-${tag}-${stamp}-${randomUUID().slice(0, 8)}`;
}

// booking_code varchar(32): UUID tanpa hubung, tepat 32 karakter.
function bookingCode(): string {
  return randomUUID().replaceAll('-', '');
}

let fixtureSequence = 0;

// cleaners.phone varchar(30): prefix digit + stamp + counter monoton, <= 30.
function fixturePhone(): string {
  const seq = String(fixtureSequence++).padStart(4, '0');
  return `0812${stamp}${seq}`;
}

type DatabaseModule = typeof import('../src/config/database.js');
type UsersModel = typeof import('../src/models/users.js');
type AddressesModel = typeof import('../src/models/addresses.js');
type CategoriesModel = typeof import('../src/models/service-categories.js');
type ServicesModel = typeof import('../src/models/services.js');
type CleanersModel = typeof import('../src/models/cleaners.js');
type BookingsModel = typeof import('../src/models/bookings.js');
type RepositoryModule =
  typeof import('../src/repositories/booking-availability.repository.js');
type ServiceModule = typeof import('../src/services/booking-availability.service.js');
type BindModule = typeof import('../src/db/bind-existing.js');

type BookingStatus =
  | 'awaiting_payment'
  | 'confirmed'
  | 'completed'
  | 'cancelled'
  | 'rescheduled';

suite('booking availability repository database', () => {
  let database: DatabaseModule['database'];
  let users: UsersModel['users'];
  let addresses: AddressesModel['addresses'];
  let categories: CategoriesModel['serviceCategories'];
  let services: ServicesModel['services'];
  let cleaners: CleanersModel['cleaners'];
  let bookings: BookingsModel['bookings'];
  let repo: ReturnType<RepositoryModule['createBookingAvailabilityRepository']>;
  let service: ReturnType<ServiceModule['createBookingAvailabilityService']>;
  let createRepository: RepositoryModule['createBookingAvailabilityRepository'];
  let createService: ServiceModule['createBookingAvailabilityService'];
  let bookingSlots: ServiceModule['BOOKING_SLOTS'];
  let bindExistingDatabase: BindModule['bindExistingDatabase'];
  let closeDatabase: DatabaseModule['closeDatabase'] | undefined;
  let pool: Pool;
  let qaVerified = false;

  const userIds: number[] = [];
  const addressIds: number[] = [];
  const categoryIds: number[] = [];
  const serviceIds: number[] = [];
  const cleanerIds: number[] = [];
  const bookingIds: number[] = [];

  beforeAll(async () => {
    // Env QA divalidasi dulu; import runtime baru dilakukan setelah lolos.
    readQaConfig();

    const databaseModule = await import('../src/config/database.js');
    const usersModule = await import('../src/models/users.js');
    const addressesModule = await import('../src/models/addresses.js');
    const categoriesModule = await import('../src/models/service-categories.js');
    const servicesModule = await import('../src/models/services.js');
    const cleanersModule = await import('../src/models/cleaners.js');
    const bookingsModule = await import('../src/models/bookings.js');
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
    cleaners = cleanersModule.cleaners;
    bookings = bookingsModule.bookings;
    createRepository = repositoryModule.createBookingAvailabilityRepository;
    createService = serviceModule.createBookingAvailabilityService;
    bookingSlots = serviceModule.BOOKING_SLOTS;
    repo = createRepository(database);
    service = createService(repo);
    bindExistingDatabase = bindModule.bindExistingDatabase;
    closeDatabase = databaseModule.closeDatabase;

    // Satu pool QA yang sama dipakai untuk DML dan koneksi caller pada kasus TX.
    pool = database.$client as Pool;
    await assertQaInstance(pool);
    qaVerified = true;
  });

  afterAll(async () => {
    try {
      if (qaVerified && database) {
        // Urutan FK: booking, cleaner, layanan, kategori, alamat, pengguna.
        if (bookingIds.length > 0) {
          await database.delete(bookings).where(inArray(bookings.id, bookingIds));
        }
        if (cleanerIds.length > 0) {
          await database.delete(cleaners).where(inArray(cleaners.id, cleanerIds));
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
      name: `Pelanggan Availability QA ${tag}`,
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
    options: { durationMinutes?: number; isActive?: boolean } = {},
  ): Promise<number> {
    const [result] = await database.insert(services).values({
      categoryId,
      name: uniq('svc'),
      slug: uniq('slug'),
      description: null,
      price: '100000',
      durationMinutes: options.durationMinutes ?? 60,
      imageUrl: null,
      isActive: options.isActive ?? true,
    });
    const id = Number(result.insertId);
    serviceIds.push(id);
    return id;
  }

  async function createCleaner(tag: string, isActive: boolean): Promise<number> {
    const phone = fixturePhone();
    expect(phone.length).toBeLessThanOrEqual(30);
    const [result] = await database.insert(cleaners).values({
      name: `Cleaner QA ${tag}`,
      phone,
      area: 'Malang',
      photoUrl: null,
      skills: null,
      status: 'available',
      isActive,
    });
    const id = Number(result.insertId);
    cleanerIds.push(id);
    return id;
  }

  async function createBooking(options: {
    customerId: number;
    serviceId: number;
    addressId: number;
    date: string;
    startTime: string;
    status: BookingStatus;
    durationMinutes?: number;
    price?: string;
  }): Promise<number> {
    const duration = options.durationMinutes ?? 60;
    const price = options.price ?? '100000';
    const [result] = await database.insert(bookings).values({
      bookingCode: bookingCode(),
      customerId: options.customerId,
      serviceId: options.serviceId,
      addressId: options.addressId,
      scheduledDate: sql`${options.date}`,
      scheduledStartTime: options.startTime,
      servicePrice: price,
      serviceDurationMinutes: duration,
      platformFee: '0',
      discountAmount: '0',
      totalAmount: price,
      status: options.status,
      completedAt: options.status === 'completed' ? new Date() : null,
    });
    const id = Number(result.insertId);
    bookingIds.push(id);
    return id;
  }

  it('countActiveCleaners bertambah satu untuk aktif dan tetap untuk nonaktif', async () => {
    const before = await repo.countActiveCleaners();
    const active = await createCleaner('count-active', true);
    const afterActive = await repo.countActiveCleaners();
    expect(afterActive).toBe(before + 1);

    const inactive = await createCleaner('count-inactive', false);
    expect(await repo.countActiveCleaners()).toBe(afterActive);
    expect(active).toBeGreaterThan(0);
    expect(inactive).toBeGreaterThan(0);
  });

  it('findService, slotUsage, dan duplicateSlots memakai status dan pemfilter fixture 2031', async () => {
    const category = await createCategory('usage');
    const activeService = await addService(category, 'usage-active', {
      durationMinutes: 60,
      isActive: true,
    });
    const inactiveService = await addService(category, 'usage-inactive', {
      durationMinutes: 90,
      isActive: false,
    });

    const customerA = await createCustomer('usage-a');
    const customerB = await createCustomer('usage-b');
    const address = await createAddress(customerA);

    const date = '2031-01-15';
    await createBooking({
      customerId: customerA,
      serviceId: activeService,
      addressId: address,
      date,
      startTime: '09:00:00',
      status: 'confirmed',
    });
    await createBooking({
      customerId: customerA,
      serviceId: activeService,
      addressId: address,
      date,
      startTime: '10:00:00',
      status: 'confirmed',
    });
    await createBooking({
      customerId: customerA,
      serviceId: activeService,
      addressId: address,
      date,
      startTime: '09:00:00',
      status: 'cancelled',
    });
    await createBooking({
      customerId: customerA,
      serviceId: activeService,
      addressId: address,
      date,
      startTime: '11:00:00',
      status: 'rescheduled',
    });
    await createBooking({
      customerId: customerB,
      serviceId: activeService,
      addressId: address,
      date,
      startTime: '12:00:00',
      status: 'confirmed',
    });
    await createBooking({
      customerId: customerA,
      serviceId: inactiveService,
      addressId: address,
      date,
      startTime: '13:00:00',
      status: 'confirmed',
    });
    await createBooking({
      customerId: customerA,
      serviceId: activeService,
      addressId: address,
      date: '2031-01-16',
      startTime: '09:00:00',
      status: 'confirmed',
    });

    expect(await repo.findService(activeService)).toEqual({
      isActive: true,
      durationMinutes: 60,
    });
    expect(await repo.findService(inactiveService)).toEqual({
      isActive: false,
      durationMinutes: 90,
    });
    expect(await repo.findService(999_999_999)).toBeNull();

    const expectedUsage = Object.fromEntries(
      bookingSlots.map((slot) => [slot, 0]),
    ) as Record<string, number>;
    expectedUsage['09:00'] = 1;
    expectedUsage['10:00'] = 1;
    expectedUsage['12:00'] = 1;
    expectedUsage['13:00'] = 1;
    expect(await service.slotUsage(date)).toEqual(expectedUsage);

    const rows = await repo.slotUsageRows(date);
    expect([...rows].sort((a, b) => a.slot.localeCompare(b.slot))).toEqual([
      { slot: '09:00', total: 1 },
      { slot: '10:00', total: 1 },
      { slot: '12:00', total: 1 },
      { slot: '13:00', total: 1 },
    ]);

    expect(await repo.duplicateSlots(customerA, activeService, date)).toEqual([
      '09:00',
      '10:00',
    ]);
    expect(await repo.duplicateSlots(customerB, activeService, date)).toEqual([
      '12:00',
    ]);
    expect(await repo.duplicateSlots(customerA, inactiveService, date)).toEqual([
      '13:00',
    ]);
    expect(
      await repo.duplicateSlots(customerA, activeService, '2031-01-16'),
    ).toEqual(['09:00']);

    const view = await service.listAvailability(date, activeService, customerA);
    expect(view.date).toBe(date);
    expect(view.serviceActive).toBe(true);
    expect(view.slots).toHaveLength(9);
    expect(view.slots.map((slot) => slot.time)).toEqual([...bookingSlots]);
    const byTime = new Map(view.slots.map((slot) => [slot.time, slot]));
    expect(byTime.get('09:00')?.available).toBe(false);
    expect(byTime.get('09:00')?.reason).toBe(
      'Anda sudah memesan layanan pada slot ini.',
    );
  });

  it('capacityBoard menghitung overlap puncak 2, adjacency half-open 1, dan excludeId', async () => {
    const category = await createCategory('board');
    const serviceId = await addService(category, 'board', {
      durationMinutes: 60,
      isActive: true,
    });
    const customer = await createCustomer('board');
    const address = await createAddress(customer);
    const date = '2031-02-10';

    const overlapA = await createBooking({
      customerId: customer,
      serviceId,
      addressId: address,
      date,
      startTime: '09:00:00',
      status: 'confirmed',
    });
    await createBooking({
      customerId: customer,
      serviceId,
      addressId: address,
      date,
      startTime: '09:00:00',
      status: 'confirmed',
    });
    await createBooking({
      customerId: customer,
      serviceId,
      addressId: address,
      date,
      startTime: '10:00:00',
      status: 'confirmed',
    });

    const board = await service.capacityBoard(date, 60);
    expect(board.usage['09:00']).toBe(2);
    expect(board.usage['10:00']).toBe(1);
    expect(board.usage['11:00']).toBe(0);
    expect(board.capacity).toBe(await repo.countActiveCleaners());

    const excluded = await service.capacityBoard(date, 60, overlapA);
    expect(excluded.usage['09:00']).toBe(1);
    expect(excluded.usage['10:00']).toBe(1);
  });

  it('koneksi caller melihat baris uncommitted, pool terpisah tidak, rollback menyisakan nol', async () => {
    const category = await createCategory('tx');
    const serviceId = await addService(category, 'tx', {
      durationMinutes: 60,
      isActive: true,
    });
    const customer = await createCustomer('tx');
    const address = await createAddress(customer);
    const date = '2031-03-20';

    const connection = await pool.getConnection();
    const releaseSpy = vi.spyOn(connection, 'release');
    const destroySpy = vi.spyOn(connection, 'destroy');
    let txOpen = false;
    let discard = false;
    try {
      await assertQaInstance(connection);
      const bound = bindExistingDatabase(connection);
      const boundRepo = createRepository(bound);
      const boundService = createService(boundRepo);

      // Counter setup dipisah dari operasi TX yang diuji.
      const beginSpy = vi.spyOn(connection, 'beginTransaction');
      const commitSpy = vi.spyOn(connection, 'commit');
      const rollbackSpy = vi.spyOn(connection, 'rollback');
      beginSpy.mockClear();
      commitSpy.mockClear();
      rollbackSpy.mockClear();

      await connection.beginTransaction();
      txOpen = true;
      const [result] = await bound.insert(bookings).values({
        bookingCode: bookingCode(),
        customerId: customer,
        serviceId,
        addressId: address,
        scheduledDate: sql`'2031-03-20'`,
        scheduledStartTime: '08:00:00',
        servicePrice: '100000',
        serviceDurationMinutes: 60,
        platformFee: '0',
        discountAmount: '0',
        totalAmount: '100000',
        status: 'confirmed',
      });
      const txBookingId = Number(result.insertId);
      bookingIds.push(txBookingId);

      const seenRows = await boundRepo.slotUsageRows(date);
      expect(seenRows).toContainEqual({ slot: '08:00', total: 1 });
      const seenUsage = await boundService.slotUsage(date);
      expect(seenUsage['08:00']).toBe(1);

      const outsideRows = await repo.slotUsageRows(date);
      expect(outsideRows).not.toContainEqual({ slot: '08:00', total: 1 });

      await connection.rollback();
      txOpen = false;
      expect(beginSpy).toHaveBeenCalledTimes(1);
      expect(commitSpy).not.toHaveBeenCalled();
      expect(rollbackSpy).toHaveBeenCalledTimes(1);

      // Tanggal kasus ini khusus; setelah rollback slot fixture benar-benar kosong.
      const afterRows = await repo.slotUsageRows(date);
      expect(afterRows).toEqual([]);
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
    expect(releaseSpy).toHaveBeenCalledTimes(1);
    expect(destroySpy).not.toHaveBeenCalled();
  });

  it('capacityBoard melihat booking lintas hari dan excludeId menghilangkannya', async () => {
    const category = await createCategory('crossday');
    const serviceId = await addService(category, 'crossday', {
      durationMinutes: 60,
      isActive: true,
    });
    const customer = await createCustomer('crossday');
    const address = await createAddress(customer);
    const date = '2031-04-05';

    const overnight = await createBooking({
      customerId: customer,
      serviceId,
      addressId: address,
      date: '2031-04-04',
      startTime: '23:30:00',
      status: 'confirmed',
      durationMinutes: 600,
      price: '500000',
    });
    // Berakhir persis di 08:00; half-open, jadi tidak menambah slot 08:00.
    await createBooking({
      customerId: customer,
      serviceId,
      addressId: address,
      date,
      startTime: '07:00:00',
      status: 'confirmed',
      durationMinutes: 60,
      price: '100000',
    });

    const board = await service.capacityBoard(date, 60);
    expect(board.usage['08:00']).toBe(1);
    expect(board.usage['09:00']).toBe(1);
    expect(board.usage['10:00']).toBe(0);

    const excluded = await service.capacityBoard(date, 60, overnight);
    expect(excluded.usage['08:00']).toBe(0);
    expect(excluded.usage['09:00']).toBe(0);
  });
});
