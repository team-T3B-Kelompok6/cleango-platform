import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mysql from 'mysql2/promise';
import type { ResultSetHeader } from 'mysql2';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

type DatabaseModule = typeof import('../src/config/database.js');
type PromoRepositoryModule = typeof import('../src/repositories/promo.repository.js');
type PromoServiceModule = typeof import('../src/services/promo.service.js');
type Promo = import('../src/types/promo.js').Promo;
type PromoInput = import('../src/types/promo.js').PromoInput;

function qaEmail(prefix: string): string {
  return `qa-promo-${prefix}-${randomUUID()}@example.invalid`;
}

function qaCode(): string {
  return `QA${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
}

function qaPhone(): string {
  return `0813${Date.now()}${randomUUID().replace(/\D/g, '').slice(0, 4)}`.slice(0, 30);
}

function promoInput(overrides: Partial<PromoInput> = {}): PromoInput {
  return {
    name: 'Promo QA',
    code: qaCode(),
    discountType: 'percentage',
    discountValue: 10,
    maxDiscount: 50000,
    minPurchase: 100000,
    scope: 'all',
    serviceIds: [],
    startsOn: '2000-01-01',
    endsOn: '2999-12-31',
    usageLimit: null,
    perCustomerLimit: 1,
    stackable: false,
    active: true,
    bannerUrl: null,
    ...overrides,
  };
}

describe.skipIf(process.env.RUN_DB_TESTS !== '1')('promo repository database', () => {
  let database: DatabaseModule['database'];
  let closeDatabase: DatabaseModule['closeDatabase'] | undefined;
  let repo: ReturnType<PromoRepositoryModule['createPromoRepository']>;
  let service: PromoServiceModule;
  let fixture: mysql.Connection;
  let qaVerified = false;
  const userIds: number[] = [];
  const promoIds: number[] = [];
  const bookingIds: number[] = [];
  const addressIds: number[] = [];
  const serviceIds: number[] = [];
  const categoryIds: number[] = [];
  let sharedServiceId = 0;

  beforeAll(async () => {
    // Env QA divalidasi dulu; import runtime baru dilakukan setelah lolos.
    const qa = readQaConfig();

    const databaseModule = await import('../src/config/database.js');
    const repositoryModule = await import('../src/repositories/promo.repository.js');
    const serviceModule = await import('../src/services/promo.service.js');

    database = databaseModule.database;
    closeDatabase = databaseModule.closeDatabase;
    repo = repositoryModule.createPromoRepository(database);
    service = serviceModule;

    fixture = await mysql.createConnection({
      host: qa.host,
      port: qa.port,
      user: qa.user,
      password: qa.password,
      database: qa.database,
    });
    // Dua client berbeda (fixture dan database.$client) harus dipastikan instance QA.
    await assertQaInstance(fixture);
    await assertQaInstance(database.$client);
    qaVerified = true;
  });

  afterAll(async () => {
    try {
      if (qaVerified) {
        // query (bukan execute): prepared statement tidak mengekspansi array pada IN (?).
        if (promoIds.length > 0) {
          await fixture.query('DELETE FROM promo_usages WHERE promo_id IN (?)', [promoIds]);
          await fixture.query('DELETE FROM promos WHERE id IN (?)', [promoIds]);
        }
        if (bookingIds.length > 0)
          await fixture.query('DELETE FROM bookings WHERE id IN (?)', [bookingIds]);
        if (addressIds.length > 0)
          await fixture.query('DELETE FROM addresses WHERE id IN (?)', [addressIds]);
        if (serviceIds.length > 0)
          await fixture.query('DELETE FROM services WHERE id IN (?)', [serviceIds]);
        if (categoryIds.length > 0)
          await fixture.query('DELETE FROM service_categories WHERE id IN (?)', [categoryIds]);
        if (userIds.length > 0)
          await fixture.query('DELETE FROM users WHERE id IN (?)', [userIds]);
      }
    } finally {
      if (fixture) await fixture.end();
      if (closeDatabase) await closeDatabase();
    }
  });

  async function insertUser(tag: string): Promise<number> {
    const [result] = await fixture.execute<ResultSetHeader>(
      `INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, 'x', 'customer')`,
      [`Pelanggan QA ${tag}`, qaEmail(tag)],
    );
    const id = Number(result.insertId);
    userIds.push(id);
    return id;
  }

  async function ensureService(): Promise<number> {
    if (sharedServiceId) return sharedServiceId;
    const [category] = await fixture.execute<ResultSetHeader>(
      `INSERT INTO service_categories (name, resource) VALUES (?, 'services')`,
      [`QA Promo Kategori ${randomUUID()}`],
    );
    const categoryId = Number(category.insertId);
    categoryIds.push(categoryId);

    const [service] = await fixture.execute<ResultSetHeader>(
      `INSERT INTO services (category_id, name, slug, description, price, duration_minutes, is_active)
       VALUES (?, ?, ?, 'qa', 100000, 60, TRUE)`,
      [categoryId, `QA Layanan ${randomUUID()}`, `qa-${randomUUID()}`],
    );
    sharedServiceId = Number(service.insertId);
    serviceIds.push(sharedServiceId);
    return sharedServiceId;
  }

  async function createBooking(userId: number): Promise<number> {
    const serviceId = await ensureService();
    const [address] = await fixture.execute<ResultSetHeader>(
      `INSERT INTO addresses (user_id, label, recipient_name, recipient_phone, street_address, is_primary)
       VALUES (?, 'QA', 'QA', ?, 'Jl. QA 1', TRUE)`,
      [userId, qaPhone()],
    );
    const addressId = Number(address.insertId);
    addressIds.push(addressId);

    const code = randomUUID().replace(/-/g, '').slice(0, 32);
    const [booking] = await fixture.execute<ResultSetHeader>(
      `INSERT INTO bookings (booking_code, customer_id, service_id, address_id, scheduled_date,
         scheduled_start_time, service_price, service_duration_minutes, total_amount)
       VALUES (?, ?, ?, ?, '2026-12-02', '09:00:00', 100000, 60, 100000)`,
      [code, userId, serviceId, addressId],
    );
    const bookingId = Number(booking.insertId);
    bookingIds.push(bookingId);
    return bookingId;
  }

  async function createPromo(overrides: Partial<PromoInput> = {}): Promise<Promo> {
    const promo = await service.insertPromo(promoInput(overrides));
    promoIds.push(Number(promo.id));
    return promo;
  }

  async function setUsedCount(promo: Promo, usedCount: number): Promise<void> {
    await fixture.execute('UPDATE promos SET used_count = ? WHERE id = ?', [
      usedCount,
      Number(promo.id),
    ]);
  }

  async function addUsage(
    promoId: number,
    bookingId: number,
    userId: number,
    status: 'reserved' | 'redeemed' | 'released',
  ): Promise<void> {
    await fixture.execute(
      `INSERT INTO promo_usages (promo_id, booking_id, user_id, discount_amount, status)
       VALUES (?, ?, ?, 1000, ?)`,
      [promoId, bookingId, userId, status],
    );
  }

  it('insert dan readback mempertahankan DTO, null, dan JSON serviceIds', async () => {
    const promo = await createPromo({
      name: 'Promo Dasar',
      maxDiscount: null,
      usageLimit: null,
      bannerUrl: null,
      startsOn: '2026-10-01',
      endsOn: '2026-10-31',
    });

    expect(promo.id).toMatch(/^\d+$/);
    expect(promo).toMatchObject({
      name: 'Promo Dasar',
      discountType: 'percentage',
      discountValue: 10,
      maxDiscount: null,
      minPurchase: 100000,
      scope: 'all',
      serviceIds: [],
      startsOn: '2026-10-01',
      endsOn: '2026-10-31',
      usageLimit: null,
      perCustomerLimit: 1,
      stackable: false,
      active: true,
      bannerUrl: null,
      usedCount: 0,
    });
    expect((await repo.findById(Number(promo.id)))?.id).toBe(Number(promo.id));
    expect(await service.findPromo(Number(promo.id))).toEqual(promo);

    const scoped = await createPromo({ scope: 'services', serviceIds: ['7', '8'] });
    expect(scoped.serviceIds).toEqual(['7', '8']);

    const nullJson = await createPromo();
    await fixture.execute('UPDATE promos SET service_ids = NULL WHERE id = ?', [
      Number(nullJson.id),
    ]);
    expect((await service.findPromo(Number(nullJson.id)))?.serviceIds).toEqual([]);
  });

  it('find by code, notfound, dan delete', async () => {
    const promo = await createPromo();
    expect((await service.findPromoByCode(promo.code))?.id).toBe(promo.id);
    expect(await service.findPromo(999999999)).toBeNull();
    expect(await service.findPromoByCode('TIDAK ADA')).toBeNull();
    expect(await service.updatePromoById(999999999, { name: 'X' })).toBeNull();
    expect(await service.deletePromoById(999999999)).toBe(false);

    expect(await service.deletePromoById(Number(promo.id))).toBe(true);
    expect(await service.findPromo(Number(promo.id))).toBeNull();
    expect(await service.deletePromoById(Number(promo.id))).toBe(false);
  });

  it('menghapus promo dari daftar tanpa menghapus riwayat pemakaian', async () => {
    const promo = await createPromo({ bannerUrl: 'https://example.invalid/used.png' });
    const id = Number(promo.id);
    const customer = await insertUser('archive');
    const booking = await createBooking(customer);
    await fixture.execute('UPDATE bookings SET promo_id = ? WHERE id = ?', [id, booking]);
    await addUsage(id, booking, customer, 'redeemed');

    expect(await service.deletePromoById(id)).toBe(true);
    expect(await service.findPromo(id)).toBeNull();
    expect(await service.findPromoByCode(promo.code)).toMatchObject({ active: false });
    expect(await service.listPromos()).not.toContainEqual(expect.objectContaining({ id: promo.id }));
    expect(await service.listPromoBanners()).not.toContainEqual(expect.objectContaining({ id: promo.id }));
    expect(await service.updatePromoById(id, { active: true })).toBeNull();
    expect(await repo.countPromoUsageByCustomer(id, customer)).toBe(1);
    const [rows] = await fixture.execute<mysql.RowDataPacket[]>('SELECT promo_id FROM bookings WHERE id = ?', [booking]);
    expect(Number(rows[0]?.promo_id)).toBe(id);
  });

  it('update sebagian, empty, dan null eksplisit mengikuti legacy', async () => {
    const promo = await createPromo({
      name: 'Nama Awal',
      maxDiscount: 50000,
      bannerUrl: 'https://example.invalid/a.png',
      scope: 'services',
      serviceIds: ['7'],
    });
    const id = Number(promo.id);

    const updated = await service.updatePromoById(id, { name: 'Nama Baru' });
    expect(updated).toMatchObject({
      name: 'Nama Baru',
      maxDiscount: 50000,
      bannerUrl: 'https://example.invalid/a.png',
      scope: 'services',
      serviceIds: ['7'],
    });

    const empty = await service.updatePromoById(id, {});
    expect(empty).toMatchObject({ name: 'Nama Baru', maxDiscount: 50000 });

    const nulled = await service.updatePromoById(id, { maxDiscount: null, bannerUrl: null });
    expect(nulled).toMatchObject({ maxDiscount: null, bannerUrl: null });

    const scopeAll = await service.updatePromoById(id, { scope: 'all', serviceIds: ['9'] });
    expect(scopeAll?.serviceIds).toEqual([]);

    // Legacy memakai input.scope, bukan nilai lama: patch serviceIds saja menyimpan daftar itu.
    const serviceOnly = await service.updatePromoById(id, { serviceIds: ['11', '12'] });
    expect(serviceOnly?.serviceIds).toEqual(['11', '12']);
  });

  it('listActivePromos memfilter aktif, window waktu, dan kuota', async () => {
    const customer = await insertUser('filter');
    const always = await createPromo({ usageLimit: null });
    const quotaOk = await createPromo({ usageLimit: 1 });
    const quotaOut = await createPromo({ usageLimit: 1 });
    await setUsedCount(quotaOut, 1);
    const expired = await createPromo({ endsOn: '2000-01-01' });
    const future = await createPromo({ startsOn: '2999-01-01' });
    const inactive = await createPromo({ active: false });

    const ids = (await service.listActivePromos(customer)).map((item) => item.id);
    expect(ids).toContain(always.id);
    expect(ids).toContain(quotaOk.id);
    expect(ids).not.toContain(quotaOut.id);
    expect(ids).not.toContain(expired.id);
    expect(ids).not.toContain(future.id);
    expect(ids).not.toContain(inactive.id);
  });

  it('listActivePromos menolak reserved/redeemed dan count mengikuti status yang sama', async () => {
    const userA = await insertUser('limit-a');
    const userB = await insertUser('limit-b');
    const bookingA = await createBooking(userA);
    const redeemedBooking = await createBooking(userA);
    const bookingB = await createBooking(userB);
    const reservedPromo = await createPromo({ perCustomerLimit: 1 });
    const redeemedPromo = await createPromo({ perCustomerLimit: 1 });
    const releasedPromo = await createPromo({ perCustomerLimit: 1 });
    await addUsage(Number(reservedPromo.id), bookingA, userA, 'reserved');
    await addUsage(Number(redeemedPromo.id), redeemedBooking, userA, 'redeemed');
    await addUsage(Number(releasedPromo.id), bookingB, userB, 'released');

    const idsA = (await service.listActivePromos(userA)).map((item) => item.id);
    const idsB = (await service.listActivePromos(userB)).map((item) => item.id);
    expect(idsA).not.toContain(reservedPromo.id);
    expect(idsA).not.toContain(redeemedPromo.id);
    expect(idsB).toContain(releasedPromo.id);
    expect(await service.countPromoUsageByCustomer(Number(reservedPromo.id), userA)).toBe(1);
    expect(await service.countPromoUsageByCustomer(Number(redeemedPromo.id), userA)).toBe(1);
    expect(await service.countPromoUsageByCustomer(Number(releasedPromo.id), userB)).toBe(0);
  });

  it('listPromoBanners hanya aktif/non-null/window dan tetap saat kuota habis', async () => {
    const customer = await insertUser('banner');
    const booking = await createBooking(customer);
    const shown = await createPromo({ bannerUrl: 'https://example.invalid/shown.png' });
    const quotaOut = await createPromo({
      bannerUrl: 'https://example.invalid/quota.png',
      usageLimit: 1,
    });
    await setUsedCount(quotaOut, 1);
    const limitOut = await createPromo({
      bannerUrl: 'https://example.invalid/limit.png',
      perCustomerLimit: 1,
    });
    await addUsage(Number(limitOut.id), booking, customer, 'reserved');
    const noImage = await createPromo({ bannerUrl: null });
    const inactive = await createPromo({
      active: false,
      bannerUrl: 'https://example.invalid/inactive.png',
    });
    const expired = await createPromo({
      endsOn: '2000-01-01',
      bannerUrl: 'https://example.invalid/expired.png',
    });
    const future = await createPromo({
      startsOn: '2999-01-01',
      bannerUrl: 'https://example.invalid/future.png',
    });

    const banners = await service.listPromoBanners();
    const ids = banners.map((item) => item.id);
    expect(ids).toContain(shown.id);
    expect(ids).toContain(quotaOut.id);
    expect(ids).toContain(limitOut.id);
    expect(ids).not.toContain(noImage.id);
    expect(ids).not.toContain(inactive.id);
    expect(ids).not.toContain(expired.id);
    expect(ids).not.toContain(future.id);
    expect(banners.find((item) => item.id === shown.id)?.imageUrl).toBe(
      'https://example.invalid/shown.png',
    );
  });

  it('kode duplikat ditolak dan tidak menghasilkan promo tambahan', async () => {
    const code = qaCode();
    const first = await createPromo({ code });
    await expect(service.insertPromo(promoInput({ code }))).rejects.toThrow();
    expect((await service.findPromoByCode(code))?.id).toBe(first.id);
  });
});
