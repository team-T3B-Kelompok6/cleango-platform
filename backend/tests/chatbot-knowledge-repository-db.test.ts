import { randomUUID } from 'node:crypto';
import { inArray, sql } from 'drizzle-orm';
import type { MySqlInsertValue } from 'drizzle-orm/mysql-core';
import type { RowDataPacket } from 'mysql2';
import type { Pool } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

type DatabaseModule = typeof import('../src/config/database.js');
type UsersModel = typeof import('../src/models/users.js');
type PromosModel = typeof import('../src/models/promos.js');
type ServicesModel = typeof import('../src/models/services.js');
type CategoriesModel = typeof import('../src/models/service-categories.js');
type AddressesModel = typeof import('../src/models/addresses.js');
type BookingsModel = typeof import('../src/models/bookings.js');
type PaymentsModel = typeof import('../src/models/payments.js');
type RepositoryModule = typeof import('../src/repositories/chatbot-knowledge.repository.js');
// Nilai insert boleh SQL (mis. CURRENT_TIMESTAMP), sama seperti parameter .values().
type PromoInsert = MySqlInsertValue<PromosModel['promos']>;

// booking_code varchar(32): UUID tanpa tanda hubung tepat 32 karakter.
const bookingCode = (): string => randomUUID().replace(/-/g, '');

// Query legacy read-only sebagai pembanding codec; hanya untuk tes.
// Bentuknya sengaja tidak memakai Drizzle agar perbandingan independen.
const REFERENCE_PROMO_SQL = `
  SELECT code, name, description, discount_type AS discountType,
    discount_value AS discountValue, maximum_discount AS maximumDiscount,
    minimum_order AS minimumOrder,
    DATE_FORMAT(ends_at, '%Y-%m-%d %H:%i:%s') AS endsAt
  FROM promos
  WHERE is_active = 1 AND starts_at <= NOW() AND ends_at > NOW()
    AND (quota IS NULL OR used_count < quota)
  ORDER BY ends_at, id
  LIMIT 20
`;

describe.skipIf(process.env.RUN_DB_TESTS !== '1')(
  'chatbot knowledge repository database',
  () => {
    let database: DatabaseModule['database'];
    let users: UsersModel['users'];
    let promos: PromosModel['promos'];
    let services: ServicesModel['services'];
    let serviceCategories: CategoriesModel['serviceCategories'];
    let addresses: AddressesModel['addresses'];
    let bookings: BookingsModel['bookings'];
    let payments: PaymentsModel['payments'];
    let closeDatabase: DatabaseModule['closeDatabase'] | undefined;
    let repo: ReturnType<RepositoryModule['createChatbotKnowledgeRepository']>;
    let qaVerified = false;

    const userIds: number[] = [];
    const promoIds: number[] = [];
    const serviceIds: number[] = [];
    const categoryIds: number[] = [];
    const addressIds: number[] = [];
    const bookingIds: number[] = [];
    const paymentIds: number[] = [];

    let activeUserId = 0;
    let inactiveUserId = 0;
    let serviceId = 0;
    let serviceName = '';
    let olderBookingId = 0;
    let newerBookingId = 0;
    let olderCode = '';
    let newerCode = '';
    let inactiveCode = '';
    let hiddenPromoCodes: string[] = [];
    let visiblePromoOne = '';
    let visiblePromoTwo = '';

    // Referensi DTO memakai pool mysql2 yang sama (decimalNumbers: true).
    async function referencePromos(): Promise<RowDataPacket[]> {
      const client = database.$client as unknown as Pool;
      const [rows] = await client.query<RowDataPacket[]>({
        sql: REFERENCE_PROMO_SQL,
      });
      return rows;
    }

    async function insertPromo(
      input: Omit<PromoInsert, 'name' | 'code'> & { code: string },
    ): Promise<number> {
      const [result] = await database
        .insert(promos)
        .values({ ...input, name: `QA ${input.code}` });
      const id = Number(result.insertId);
      promoIds.push(id);
      return id;
    }

    beforeAll(async () => {
      // Env QA divalidasi dulu; import runtime baru dilakukan setelah lolos.
      readQaConfig();

      const databaseModule = await import('../src/config/database.js');
      const usersModule = await import('../src/models/users.js');
      const promosModule = await import('../src/models/promos.js');
      const servicesModule = await import('../src/models/services.js');
      const categoriesModule = await import('../src/models/service-categories.js');
      const addressesModule = await import('../src/models/addresses.js');
      const bookingsModule = await import('../src/models/bookings.js');
      const paymentsModule = await import('../src/models/payments.js');
      const repositoryModule = await import(
        '../src/repositories/chatbot-knowledge.repository.js'
      );

      database = databaseModule.database;
      users = usersModule.users;
      promos = promosModule.promos;
      services = servicesModule.services;
      serviceCategories = categoriesModule.serviceCategories;
      addresses = addressesModule.addresses;
      bookings = bookingsModule.bookings;
      payments = paymentsModule.payments;
      closeDatabase = databaseModule.closeDatabase;
      repo = repositoryModule.createChatbotKnowledgeRepository(database);

      await assertQaInstance(database.$client);
      qaVerified = true;

      const suffix = randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase();
      const future = (year: number, month = 1, day = 1): Date =>
        new Date(Date.UTC(year, month - 1, day, 0, 0, 0));

      visiblePromoOne = `QA1${suffix}`;
      visiblePromoTwo = `QA2${suffix}`;
      const quotaFull = `QA3${suffix}`;
      const notStarted = `QA4${suffix}`;
      const expired = `QA5${suffix}`;
      const inactive = `QA6${suffix}`;
      hiddenPromoCodes = [quotaFull, notStarted, expired, inactive];

      await insertPromo({
        code: visiblePromoOne,
        discountType: 'percentage',
        discountValue: '12.50',
        maximumDiscount: null,
        minimumOrder: '10000.00',
        quota: null,
        usedCount: 0,
        startsAt: future(2020),
        endsAt: future(2027, 1, 2),
        isActive: true,
      });
      await insertPromo({
        code: visiblePromoTwo,
        discountType: 'fixed',
        discountValue: '15000.00',
        maximumDiscount: '25000.50',
        minimumOrder: '50000.00',
        quota: 5,
        usedCount: 4,
        startsAt: future(2020),
        endsAt: future(2027, 1, 3),
        isActive: true,
      });
      await insertPromo({
        code: quotaFull,
        discountType: 'percentage',
        discountValue: '10.00',
        maximumDiscount: null,
        minimumOrder: '0.00',
        quota: 5,
        usedCount: 5,
        startsAt: future(2020),
        endsAt: future(2027, 1, 4),
        isActive: true,
      });
      await insertPromo({
        code: notStarted,
        discountType: 'percentage',
        discountValue: '10.00',
        maximumDiscount: null,
        minimumOrder: '0.00',
        quota: null,
        usedCount: 0,
        startsAt: future(2099),
        endsAt: future(2100),
        isActive: true,
      });
      await insertPromo({
        code: expired,
        discountType: 'percentage',
        discountValue: '10.00',
        maximumDiscount: null,
        minimumOrder: '0.00',
        quota: null,
        usedCount: 0,
        startsAt: future(2000),
        endsAt: future(2001),
        isActive: true,
      });
      await insertPromo({
        code: inactive,
        discountType: 'percentage',
        discountValue: '10.00',
        maximumDiscount: null,
        minimumOrder: '0.00',
        quota: null,
        usedCount: 0,
        startsAt: future(2020),
        endsAt: future(2028),
        isActive: false,
      });

      const [category] = await database.insert(serviceCategories).values({
        name: `QA Chat ${suffix}`,
        resource: 'services',
      });
      const categoryId = Number(category.insertId);
      categoryIds.push(categoryId);

      serviceName = `QA Chat Service ${suffix}`;
      const [service] = await database.insert(services).values({
        categoryId,
        name: serviceName,
        slug: `qa-chat-service-${suffix.toLowerCase()}`,
        price: '75000.00',
        durationMinutes: 90,
        isActive: true,
      });
      serviceId = Number(service.insertId);
      serviceIds.push(serviceId);

      async function createCustomer(tag: string, isActive: boolean): Promise<number> {
        const [result] = await database.insert(users).values({
          name: `Pelanggan QA ${tag}`,
          email: `qa-chat-${tag}-${randomUUID()}@example.invalid`,
          passwordHash: 'hash-qa',
          phone: null,
          isActive,
        });
        const id = Number(result.insertId);
        userIds.push(id);
        return id;
      }

      activeUserId = await createCustomer('active', true);
      inactiveUserId = await createCustomer('inactive', false);

      const [address] = await database.insert(addresses).values({
        userId: activeUserId,
        label: 'Rumah QA',
        recipientName: 'Pelanggan QA',
        recipientPhone: '081234567890',
        streetAddress: 'Jl. QA Chat No. 1',
      });
      const addressId = Number(address.insertId);
      addressIds.push(addressId);

      async function insertBooking(
        customerId: number,
        code: string,
        scheduledDate: Date,
        scheduledStartTime: string,
      ): Promise<number> {
        const [result] = await database.insert(bookings).values({
          bookingCode: code,
          customerId,
          serviceId,
          addressId,
          scheduledDate,
          scheduledStartTime,
          servicePrice: '75000.00',
          serviceDurationMinutes: 90,
          totalAmount: '75000.00',
        });
        const id = Number(result.insertId);
        bookingIds.push(id);
        return id;
      }

      olderCode = bookingCode();
      newerCode = bookingCode();
      inactiveCode = bookingCode();
      olderBookingId = await insertBooking(
        activeUserId,
        olderCode,
        new Date('2031-05-04T00:00:00Z'),
        '09:15:00',
      );
      newerBookingId = await insertBooking(
        activeUserId,
        newerCode,
        new Date('2031-05-05T00:00:00Z'),
        '13:45:00',
      );
      await insertBooking(
        inactiveUserId,
        inactiveCode,
        new Date('2031-05-06T00:00:00Z'),
        '08:00:00',
      );

      const [payment] = await database.insert(payments).values({
        bookingId: newerBookingId,
        method: 'qris',
        amount: '75000.00',
        status: 'paid',
      });
      paymentIds.push(Number(payment.insertId));
    });

    afterAll(async () => {
      try {
        if (qaVerified) {
          // Urutan FK: pembayaran, booking, alamat, layanan, kategori, promo, user.
          if (paymentIds.length)
            await database.delete(payments).where(inArray(payments.id, paymentIds));
          if (bookingIds.length)
            await database.delete(bookings).where(inArray(bookings.id, bookingIds));
          if (addressIds.length)
            await database.delete(addresses).where(inArray(addresses.id, addressIds));
          if (serviceIds.length)
            await database.delete(services).where(inArray(services.id, serviceIds));
          if (categoryIds.length)
            await database
              .delete(serviceCategories)
              .where(inArray(serviceCategories.id, categoryIds));
          if (promoIds.length)
            await database.delete(promos).where(inArray(promos.id, promoIds));
          if (userIds.length)
            await database.delete(users).where(inArray(users.id, userIds));
        }
      } finally {
        if (closeDatabase) await closeDatabase();
      }
    });

    it('hanya promo aktif dengan periode dan kuota, urut ends lalu id, maksimal 20', async () => {
      const reference = await referencePromos();
      expect(reference.map((row) => row.code)).toEqual(
        expect.arrayContaining([visiblePromoOne, visiblePromoTwo]),
      );

      const result = await repo.listChatPromos();

      // Parity delapan field terhadap hasil legacy, bukan asersi opsional.
      expect(result).toEqual(reference);

      for (const code of hiddenPromoCodes)
        expect(result.some((promo) => promo.code === code)).toBe(false);

      for (const promo of result) {
        expect(typeof promo.discountValue).toBe('number');
        expect(
          promo.maximumDiscount === null ||
            typeof promo.maximumDiscount === 'number',
        ).toBe(true);
        expect(typeof promo.minimumOrder).toBe('number');
        expect(promo.endsAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
      }
    });

    it('tanpa reference mengambil pesanan terbaru; payment nullable', async () => {
      const latest = await repo.findChatOrder(activeUserId);

      expect(latest).toMatchObject({
        bookingCode: newerCode,
        service: serviceName,
        status: 'awaiting_payment',
        date: '2031-05-05',
        time: '13:45',
        paymentStatus: 'paid',
      });
      expect(latest?.service).toContain('QA Chat Service');
      expect(latest?.bookingCode).not.toBe(olderCode);
    });

    it('reference kode dan id numerik dibatasi pemilik aktif', async () => {
      const byCode = await repo.findChatOrder(activeUserId, olderCode);
      expect(byCode).toMatchObject({
        bookingCode: olderCode,
        date: '2031-05-04',
        time: '09:15',
        paymentStatus: null,
      });
      expect(byCode?.service).toContain('QA Chat Service');

      const byId = await repo.findChatOrder(activeUserId, String(olderBookingId));
      expect(byId?.bookingCode).toBe(olderCode);

      expect(await repo.findChatOrder(activeUserId, inactiveCode)).toBeNull();
      expect(await repo.findChatOrder(inactiveUserId)).toBeNull();
      expect(await repo.findChatOrder(inactiveUserId, inactiveCode)).toBeNull();
    });

    it('string kosong tetap menjadi filter, bukan mengambil pesanan terbaru', async () => {
      expect(await repo.findChatOrder(activeUserId, '')).toBeNull();
      // Spasi juga filter literal (bukan undefined), jadi hasilnya null.
      expect(await repo.findChatOrder(activeUserId, ' ')).toBeNull();
    });

    it('notfound: reference tak dikenal mengembalikan null', async () => {
      expect(await repo.findChatOrder(activeUserId, 'TIDAK-ADA')).toBeNull();
      expect(await repo.findChatOrder(activeUserId, '999999999')).toBeNull();
    });

    it('memotong hasil ke tepat 20 promo eligible global', async () => {
      // 21 kandidat eligible ditambahkan setelah guard filter selesai berjalan.
      const suffix = `QQ${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
      const insertedCodes: string[] = [];
      for (let index = 0; index < 21; index += 1) {
        const code = `${suffix}${String(index).padStart(2, '0')}`;
        await insertPromo({
          code,
          discountType: 'fixed',
          discountValue: '1000.00',
          maximumDiscount: null,
          minimumOrder: '0.00',
          quota: null,
          usedCount: 0,
          // Waktu relatif DB supaya selalu eligible; endsAt unik untuk urutan.
          startsAt: sql`TIMESTAMPADD(DAY, -1, CURRENT_TIMESTAMP)`,
          endsAt: sql`TIMESTAMPADD(DAY, ${30 + index}, CURRENT_TIMESTAMP)`,
          isActive: true,
        });
        insertedCodes.push(code);
      }

      const reference = await referencePromos();
      expect(reference).toHaveLength(20);

      const result = await repo.listChatPromos();

      // Eligibility global termasuk seed sah, urut endsAt lalu id, LIMIT 20.
      expect(result).toEqual(reference);
      expect(result).toHaveLength(20);

      const codes = result.map((promo) => promo.code);
      // 21 kandidat baru + seed sah melebihi 20, jadi ada kandidat terpotong.
      expect(insertedCodes.some((code) => !codes.includes(code))).toBe(true);

      const endsAt = result.map((promo) => promo.endsAt);
      expect(endsAt).toEqual([...endsAt].sort());
    });
  },
);
