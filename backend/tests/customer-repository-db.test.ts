import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

type DatabaseModule = typeof import('../src/config/database.js');
type UsersModel = typeof import('../src/models/users.js');
type AddressesModel = typeof import('../src/models/addresses.js');
type BookingsModel = typeof import('../src/models/bookings.js');
type PaymentsModel = typeof import('../src/models/payments.js');
type ServicesModel = typeof import('../src/models/services.js');
type ServiceCategoriesModel = typeof import('../src/models/service-categories.js');
type CustomerRepositoryModule = typeof import('../src/repositories/customer.repository.js');
type CustomerServiceModule = typeof import('../src/services/customer.service.js');

function qaEmail(prefix: string): string {
  return `qa-${prefix}-${randomUUID()}@example.invalid`;
}

function bookingCode(): string {
  // booking_code varchar(32): UUID tanpa tanda hubung tepat 32 karakter.
  return randomUUID().replaceAll('-', '');
}

describe.skipIf(process.env.RUN_DB_TESTS !== '1')('customer repository database', () => {
  let database: DatabaseModule['database'];
  let users: UsersModel['users'];
  let addresses: AddressesModel['addresses'];
  let bookings: BookingsModel['bookings'];
  let payments: PaymentsModel['payments'];
  let services: ServicesModel['services'];
  let serviceCategories: ServiceCategoriesModel['serviceCategories'];
  let closeDatabase: DatabaseModule['closeDatabase'] | undefined;
  let repo: ReturnType<CustomerRepositoryModule['createCustomerRepository']>;
  let service: CustomerServiceModule;
  let qaVerified = false;
  let seedAdminId: number;
  let seedAdminBefore: UsersModel['users']['$inferSelect'] | undefined;

  const userIds: number[] = [];
  const addressIds: number[] = [];
  const bookingIds: number[] = [];
  const paymentIds: number[] = [];
  const serviceIds: number[] = [];
  const categoryIds: number[] = [];

  beforeAll(async () => {
    // Env QA divalidasi dulu; import runtime baru dilakukan setelah lolos.
    readQaConfig();

    const databaseModule = await import('../src/config/database.js');
    const usersModule = await import('../src/models/users.js');
    const addressesModule = await import('../src/models/addresses.js');
    const bookingsModule = await import('../src/models/bookings.js');
    const paymentsModule = await import('../src/models/payments.js');
    const servicesModule = await import('../src/models/services.js');
    const categoriesModule = await import('../src/models/service-categories.js');
    const repositoryModule = await import('../src/repositories/customer.repository.js');
    const serviceModule = await import('../src/services/customer.service.js');

    database = databaseModule.database;
    users = usersModule.users;
    addresses = addressesModule.addresses;
    bookings = bookingsModule.bookings;
    payments = paymentsModule.payments;
    services = servicesModule.services;
    serviceCategories = categoriesModule.serviceCategories;
    closeDatabase = databaseModule.closeDatabase;
    repo = repositoryModule.createCustomerRepository(database);
    service = serviceModule;

    // Satu koneksi yang sama membuktikan instance QA; cleanup baru sah setelah ini.
    await assertQaInstance(database.$client);
    qaVerified = true;
    const seedAdmins = await database.select({ id: users.id }).from(users)
      .where(and(eq(users.email, 'admin@cleango.id'), eq(users.role, 'admin')));
    if (seedAdmins[0]) {
      seedAdminId = seedAdmins[0].id;
      [seedAdminBefore] = await database.select().from(users).where(eq(users.id, seedAdminId));
    }
  });

  afterAll(async () => {
    try {
      if (!qaVerified) return;
      // Urutan FK: payment, booking, alamat, layanan, kategori, baru customer.
      if (paymentIds.length > 0)
        await database.delete(payments).where(inArray(payments.id, paymentIds));
      if (bookingIds.length > 0)
        await database.delete(bookings).where(inArray(bookings.id, bookingIds));
      if (addressIds.length > 0)
        await database.delete(addresses).where(inArray(addresses.id, addressIds));
      if (serviceIds.length > 0)
        await database.delete(services).where(inArray(services.id, serviceIds));
      if (categoryIds.length > 0)
        await database.delete(serviceCategories).where(inArray(serviceCategories.id, categoryIds));
      if (userIds.length > 0)
        await database.delete(users).where(inArray(users.id, userIds));
    } finally {
      try {
        if (qaVerified && seedAdminBefore) {
          const [seedAdminAfter] = await database.select().from(users).where(eq(users.id, seedAdminId));
          // Boolean saja: kegagalan tidak mencetak identitas/hash seed.
          expect(isDeepStrictEqual(seedAdminAfter, seedAdminBefore)).toBe(true);
        }
      } finally {
        if (closeDatabase) await closeDatabase();
      }
    }
  });

  async function createUser(
    tag: string,
    overrides: { phone?: string | null; name?: string } = {},
  ): Promise<number> {
    const [result] = await database.insert(users).values({
      name: overrides.name ?? `Pelanggan QA ${tag}`,
      email: qaEmail(tag),
      passwordHash: 'hash-qa',
      phone: overrides.phone ?? null,
      role: 'customer',
    });
    const id = Number(result.insertId);
    userIds.push(id);
    return id;
  }

  async function createAddress(
    userId: number,
    overrides: { isPrimary?: boolean; streetAddress?: string; city?: string } = {},
  ): Promise<number> {
    const [result] = await database.insert(addresses).values({
      userId,
      label: 'Rumah',
      recipientName: 'Penerima QA',
      recipientPhone: '081234567890',
      streetAddress: overrides.streetAddress ?? 'Jl. QA No. 1',
      city: overrides.city ?? 'Malang',
      isPrimary: overrides.isPrimary ?? false,
    });
    const id = Number(result.insertId);
    addressIds.push(id);
    return id;
  }

  async function createService(tag: string): Promise<number> {
    const [category] = await database.insert(serviceCategories).values({
      name: `Kategori QA ${tag} ${randomUUID()}`,
      resource: 'services',
    });
    const categoryId = Number(category.insertId);
    categoryIds.push(categoryId);

    const [result] = await database.insert(services).values({
      categoryId,
      name: `Layanan QA ${tag} ${randomUUID()}`,
      slug: `qa-${tag}-${randomUUID()}`,
      price: '100000.00',
      durationMinutes: 60,
      isActive: true,
    });
    const id = Number(result.insertId);
    serviceIds.push(id);
    return id;
  }

  async function createBooking(
    customerId: number,
    serviceId: number,
    addressId: number,
    overrides: { status?: 'awaiting_payment' | 'confirmed' | 'completed' | 'cancelled'; totalAmount?: string } = {},
  ): Promise<number> {
    const [result] = await database.insert(bookings).values({
      bookingCode: bookingCode(),
      customerId,
      serviceId,
      addressId,
      scheduledDate: new Date('2026-12-01T00:00:00.000Z'),
      scheduledStartTime: '10:00:00',
      servicePrice: overrides.totalAmount ?? '100000.00',
      serviceDurationMinutes: 60,
      totalAmount: overrides.totalAmount ?? '100000.00',
      status: overrides.status ?? 'confirmed',
    });
    const id = Number(result.insertId);
    bookingIds.push(id);
    return id;
  }

  async function createPayment(
    bookingId: number,
    method: 'dana' | 'gopay' | 'qris' | 'cash',
    status: 'pending' | 'paid' | 'failed' | 'expired' | 'refunded',
    amount: string,
  ): Promise<number> {
    const [result] = await database.insert(payments).values({
      bookingId,
      method,
      status,
      amount,
    });
    const id = Number(result.insertId);
    paymentIds.push(id);
    return id;
  }

  it('list hanya role customer, memetakan DTO, dan mengurutkan created_at/id descending', async () => {
    const listPhone = '081234567890';
    const firstId = await createUser('list-a', { phone: listPhone });
    await createAddress(firstId, { isPrimary: true, streetAddress: 'Jl. A', city: 'Malang' });
    const secondId = await createUser('list-b', { phone: null });
    const adminId = seedAdminId;

    const list = await service.listCustomers();
    const ids = list.map((item) => item.id);
    expect(ids).toContain(String(firstId));
    expect(ids).toContain(String(secondId));
    expect(ids).not.toContain(String(adminId));

    const first = list.find((item) => item.id === String(firstId))!;
    expect(first).toMatchObject({
      name: 'Pelanggan QA list-a',
      phone: listPhone,
      address: 'Jl. A',
      area: 'Malang',
      active: true,
      orderCount: 0,
      totalSpent: 0,
    });
    expect(typeof first.orderCount).toBe('number');
    expect(typeof first.totalSpent).toBe('number');
    expect(first.joined).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const second = list.find((item) => item.id === String(secondId))!;
    expect(second.phone).toBe('');
    expect(second.address).toBe('');
    expect(second.area).toBeUndefined();

    const secondIndex = list.findIndex((item) => item.id === String(secondId));
    const firstIndex = list.findIndex((item) => item.id === String(firstId));
    expect(secondIndex).toBeLessThan(firstIndex);
  });

  it('findCustomer null untuk admin dan id tidak ditemukan', async () => {
    const customerId = await createUser('find-null');
    const adminId = seedAdminId;

    expect(await service.findCustomer(customerId)).not.toBeNull();
    expect(await service.findCustomer(adminId)).toBeNull();
    expect(await service.findCustomer(999999999)).toBeNull();
    expect(await repo.findCustomer(adminId)).toBeNull();
  });

  it('statistik hanya menghitung booking eligible dan pembayaran kosong/cash/paid', async () => {
    const customerId = await createUser('stats');
    const serviceId = await createService('stats');
    const addressId = await createAddress(customerId, { isPrimary: true });

    const cash = await createBooking(customerId, serviceId, addressId, {
      status: 'confirmed',
      totalAmount: '100000.00',
    });
    await createPayment(cash, 'cash', 'paid', '100000.00');

    const pendingDigital = await createBooking(customerId, serviceId, addressId, {
      status: 'completed',
      totalAmount: '50000.00',
    });
    await createPayment(pendingDigital, 'qris', 'pending', '50000.00');

    const awaiting = await createBooking(customerId, serviceId, addressId, {
      status: 'awaiting_payment',
      totalAmount: '70000.00',
    });
    void awaiting;

    const paidDigital = await createBooking(customerId, serviceId, addressId, {
      status: 'confirmed',
      totalAmount: '25000.00',
    });
    await createPayment(paidDigital, 'qris', 'paid', '25000.00');

    const paidOther = await createBooking(customerId, serviceId, addressId, {
      status: 'completed',
      totalAmount: '15000.00',
    });
    await createPayment(paidOther, 'dana', 'paid', '15000.00');

    const found = await service.findCustomer(customerId);
    expect(found).toMatchObject({ orderCount: 3, totalSpent: 140000 });
    expect(typeof found!.orderCount).toBe('number');
    expect(typeof found!.totalSpent).toBe('number');
  });

  it('update nama/alamat tanpa mengubah kontak atau akses, dan delete memfilter role customer', async ({ skip }) => {
    if (!seedAdminBefore) skip('Admin seed QA belum tersedia.');
    const updatePhone = '081234567891';
    const customerId = await createUser('update', { phone: updatePhone });
    const adminId = seedAdminId;
    const accountColumns = {
      id: users.id, email: users.email, phone: users.phone, avatarUrl: users.avatarUrl,
      passwordHash: users.passwordHash, role: users.role, authProvider: users.authProvider,
      isActive: users.isActive, passwordChangedAt: users.passwordChangedAt, createdAt: users.createdAt,
    };
    const accountBefore = await database.select(accountColumns).from(users).where(eq(users.id, customerId));
    expect(accountBefore.length).toBe(1);
    const before = await repo.findCustomer(customerId);
    expect(before).not.toBeNull();
    const addressId = await createAddress(customerId, {
      isPrimary: true,
      streetAddress: 'Jl. Lama',
      city: 'Malang',
    });

    const updated = await service.updateCustomerById(customerId, {
      name: 'Nama Baru',
      address: 'Jl. Baru',
    });

    expect(updated).toMatchObject({
      id: String(customerId),
      name: 'Nama Baru',
      address: 'Jl. Baru',
    });
    const addressRows = await database
      .select({ streetAddress: addresses.streetAddress })
      .from(addresses)
      .where(inArray(addresses.id, [addressId]));
    expect(addressRows[0]?.streetAddress).toBe('Jl. Baru');

    await service.updateCustomerById(customerId, { name: 'Hanya Nama' });
    const record = await repo.findCustomer(customerId);
    expect(record?.name).toBe('Hanya Nama');
    expect(record?.email).toBe(before!.email);
    expect(record?.phone).toBe(updatePhone);
    expect(record?.isActive).toBe(true);
    const accountAfter = await database.select(accountColumns).from(users).where(eq(users.id, customerId));
    expect(isDeepStrictEqual(accountAfter, accountBefore)).toBe(true);

    // Negative probe dipertahankan untuk review LX; belum diizinkan dijalankan.
    expect(await service.updateCustomerById(adminId, { name: 'Dilarang' })).toBeNull();
    expect(await service.deleteCustomerById(adminId)).toBe(false);

    expect(await service.updateCustomerById(999999999, { name: 'Nyasar' })).toBeNull();
    expect(await service.deleteCustomerById(999999999)).toBe(false);
  });

  it('sinkronisasi alamat utama: ubah, kosongkan, dan buat dengan nilai lama', async () => {
    const userId = await createUser('address-existing', {
      name: 'Budi QA',
      phone: '0812999888',
    });
    const addressId = await createAddress(userId, {
      isPrimary: true,
      streetAddress: 'Jl. Lama',
      city: 'Malang',
    });

    await service.updateCustomerById(userId, { address: '  Jl. Baru  ' });
    expect((await repo.findPrimaryAddressForUpdate(userId))?.id).toBe(addressId);
    const rows = await database
      .select({ streetAddress: addresses.streetAddress, city: addresses.city })
      .from(addresses)
      .where(inArray(addresses.id, [addressId]));
    expect(rows[0]).toEqual({ streetAddress: 'Jl. Baru', city: 'Malang' });

    await service.updateCustomerById(userId, { address: '' });
    const cleared = await database
      .select({ streetAddress: addresses.streetAddress })
      .from(addresses)
      .where(inArray(addresses.id, [addressId]));
    expect(cleared[0]?.streetAddress).toBe('');

    const newUserId = await createUser('address-new', {
      name: 'Siti QA',
      phone: '0812111222',
    });
    await service.updateCustomerById(newUserId, { address: 'Jl. Baru Ada' });
    const createdRows = await database
      .select()
      .from(addresses)
      .where(inArray(addresses.userId, [newUserId]));
    expect(createdRows).toHaveLength(1);
    expect(createdRows[0]).toMatchObject({
      label: 'Rumah',
      recipientName: 'Siti QA',
      recipientPhone: '0812111222',
      streetAddress: 'Jl. Baru Ada',
      city: 'Malang',
      province: 'Jawa Timur',
      isPrimary: true,
    });
    const createdId = Number(createdRows[0]!.id);
    if (!addressIds.includes(createdId)) addressIds.push(createdId);

    const emptyOnlyUser = await createUser('address-empty-only');
    await service.updateCustomerById(emptyOnlyUser, { address: '   ' });
    expect(
      await database.select({ id: addresses.id }).from(addresses).where(inArray(addresses.userId, [emptyOnlyUser])),
    ).toHaveLength(0);
  });

  it('protects active orders and pending payment, then archives without losing paid history', async () => {
    const id = await createUser('archive-orders');
    const otherId = await createUser('archive-neighbor');
    const addressId = await createAddress(id);
    const serviceId = await createService('archive-orders');
    const idBooking = await createBooking(id, serviceId, addressId);
    const cancelled = await createBooking(id, serviceId, addressId, { status: 'cancelled' });
    const [cancelledReceipt] = await database.insert(payments).values({
      bookingId: cancelled, amount: '100000.00', method: 'cash', status: 'pending',
    });
    paymentIds.push(Number(cancelledReceipt.insertId));
    await expect(service.deleteCustomerById(id)).rejects.toMatchObject({ statusCode: 409 });
    expect(await service.findCustomer(id)).not.toBeNull();
    await database.update(bookings).set({ status: 'completed' }).where(eq(bookings.id, idBooking));
    const [receipt] = await database.insert(payments).values({
      bookingId: idBooking, amount: '100000.00', method: 'qris', status: 'pending',
    });
    const paymentId = Number(receipt.insertId);
    paymentIds.push(paymentId);
    await expect(service.deleteCustomerById(id)).rejects.toMatchObject({ statusCode: 409 });
    await database.update(payments).set({ status: 'paid' }).where(eq(payments.id, paymentId));
    const { findOrder, listOrders } = await import('../src/modules/order/order-read.js');
    expect(await findOrder(idBooking)).not.toBeNull();
    expect(await service.deleteCustomerById(id)).toBe(true);
    expect(await service.findCustomer(id)).toBeNull();
    expect(await service.findCustomer(otherId)).not.toBeNull();
    expect(await findOrder(idBooking)).toBeNull();
    expect((await listOrders()).some((order) => Number(order.id) === idBooking)).toBe(false);
    expect((await listOrders(true)).find((order) => Number(order.id) === idBooking)).toMatchObject({
      customerArchived: true, paymentStatus: 'paid',
    });
    const { isTokenRevoked } = await import('../src/repositories/user.repository.js');
    expect(await isTokenRevoked(id, Math.floor(Date.now() / 1000))).toBe(true);
  });

  it('finds the matching Midtrans session of a cancelled order for reconciliation', async () => {
    const id = await createUser('archive-qris');
    const otherId = await createUser('archive-qris-other');
    const addressId = await createAddress(id);
    const serviceId = await createService('archive-qris');
    const bookingId = await createBooking(id, serviceId, addressId, { status: 'cancelled' });
    const reference = 'mid-' + randomUUID();
    const [receipt] = await database.insert(payments).values({
      bookingId, amount: '100000.00', method: 'qris', status: 'pending', gatewayReference: reference,
    });
    paymentIds.push(Number(receipt.insertId));
    const { paymentSessions } = await import('../src/models/payment-sessions.js');
    await database.insert(paymentSessions).values({
      bookingId, referenceId: reference, sessionId: reference,
      method: 'qris', amount: '100000.00', status: 'active',
    });
    expect(await repo.listCancelledPaymentBookings(id)).toEqual([bookingId]);
    expect(await repo.listCancelledPaymentBookings(otherId)).toEqual([]);
  });

  it('releases archived login contacts for a new account without restoring old access', async () => {
    const phone = '081200065432';
    const id = await createUser('reusable-identity', { phone });
    const [prior] = await database.select({ email: users.email }).from(users).where(eq(users.id, id));
    const email = prior!.email;
    const { passwordResetOtps } = await import('../src/models/password-reset-otps.js');
    await database.insert(passwordResetOtps).values({ userId: id, channel: 'whatsapp',
      destination: phone, codeHash: 'fixture', expiresAt: new Date(Date.now() + 300_000),
    });
    expect(await service.deleteCustomerById(id)).toBe(true);
    const repository = await import('../src/repositories/user.repository.js');
    expect(await repository.findUserByEmail(email)).toBeNull();
    expect(await repository.findUsersByNormalizedPhone(phone)).toEqual([]);
    expect(await database.select({ id: passwordResetOtps.id }).from(passwordResetOtps).where(eq(passwordResetOtps.userId, id))).toEqual([]);
    const [stored] = await database.select({ phone: users.phone, email: users.email, passwordHash: users.passwordHash }).from(users).where(eq(users.id, id));
    expect(stored?.phone).toBeNull();
    expect(stored?.email).not.toBe(email);
    expect(stored?.passwordHash).toBe('!archived');
    const recreated = await repository.insertCustomer({ name: 'Pelanggan QA Baru', phone, email, passwordHash: 'qa-new' });
    userIds.push(recreated.id);
    expect(recreated.id).not.toBe(id);
    expect(await repository.isTokenRevoked(id, Math.floor(Date.now() / 1000))).toBe(true);
  });

  it('delete customer: true sekali, false untuk admin/nyasar', async () => {
    const customerId = await createUser('delete');
    expect(await service.deleteCustomerById(customerId)).toBe(true);
    expect(await service.findCustomer(customerId)).toBeNull();
    expect(await service.deleteCustomerById(customerId)).toBe(false);
  });
});
