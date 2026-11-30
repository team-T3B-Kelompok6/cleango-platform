import { randomUUID } from 'node:crypto';
import type { Pool } from 'mysql2/promise';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

const stamp = Date.now();
const suite = describe.skipIf(process.env.RUN_DB_TESTS !== '1');

function uniq(tag: string): string {
  return `qa-cat-${tag}-${stamp}-${randomUUID().slice(0, 8)}`;
}

// booking_code varchar(32): UUID tanpa hubung, tepat 32 karakter.
function bookingCode(): string {
  return randomUUID().replaceAll('-', '');
}

type DatabaseModule = typeof import('../src/config/database.js');
type UsersModel = typeof import('../src/models/users.js');
type CategoriesModel = typeof import('../src/models/service-categories.js');
type ServicesModel = typeof import('../src/models/services.js');
type ServiceInclusionsModel = typeof import('../src/models/service-inclusions.js');
type AddressesModel = typeof import('../src/models/addresses.js');
type BookingsModel = typeof import('../src/models/bookings.js');
type ReviewsModel = typeof import('../src/models/reviews.js');
type ReviewPhotosModel = typeof import('../src/models/review-photos.js');
type RepositoryModule =
  typeof import('../src/repositories/catalog-service.repository.js');

suite('catalog service repository database', () => {
  let database: DatabaseModule['database'];
  let users: UsersModel['users'];
  let categories: CategoriesModel['serviceCategories'];
  let services: ServicesModel['services'];
  let serviceInclusions: ServiceInclusionsModel['serviceInclusions'];
  let addresses: AddressesModel['addresses'];
  let bookings: BookingsModel['bookings'];
  let reviews: ReviewsModel['reviews'];
  let reviewPhotos: ReviewPhotosModel['reviewPhotos'];
  let repo: ReturnType<RepositoryModule['createCatalogServiceRepository']>;
  let closeDatabase: DatabaseModule['closeDatabase'] | undefined;
  let qaVerified = false;

  const userIds: number[] = [];
  const categoryIds: number[] = [];
  const serviceIds: number[] = [];
  const addressIds: number[] = [];
  const bookingIds: number[] = [];
  const reviewIds: number[] = [];

  beforeAll(async () => {
    // Env QA divalidasi dulu; import runtime baru dilakukan setelah lolos.
    readQaConfig();

    const databaseModule = await import('../src/config/database.js');
    const usersModule = await import('../src/models/users.js');
    const categoriesModule = await import('../src/models/service-categories.js');
    const servicesModule = await import('../src/models/services.js');
    const serviceInclusionsModule = await import(
      '../src/models/service-inclusions.js'
    );
    const addressesModule = await import('../src/models/addresses.js');
    const bookingsModule = await import('../src/models/bookings.js');
    const reviewsModule = await import('../src/models/reviews.js');
    const reviewPhotosModule = await import('../src/models/review-photos.js');
    const repositoryModule = await import(
      '../src/repositories/catalog-service.repository.js'
    );

    database = databaseModule.database;
    users = usersModule.users;
    categories = categoriesModule.serviceCategories;
    services = servicesModule.services;
    serviceInclusions = serviceInclusionsModule.serviceInclusions;
    addresses = addressesModule.addresses;
    bookings = bookingsModule.bookings;
    reviews = reviewsModule.reviews;
    reviewPhotos = reviewPhotosModule.reviewPhotos;
    repo = repositoryModule.createCatalogServiceRepository(database);
    closeDatabase = databaseModule.closeDatabase;

    // Satu koneksi yang sama membuktikan instance QA; DML baru sah setelah ini.
    await assertQaInstance(database.$client as Pool);
    qaVerified = true;
  });

  afterAll(async () => {
    try {
      if (qaVerified && database) {
        // Urutan FK: foto, ulasan, booking, layanan, kategori, alamat, pengguna.
        if (reviewIds.length > 0) {
          await database
            .delete(reviewPhotos)
            .where(inArray(reviewPhotos.reviewId, reviewIds));
          await database.delete(reviews).where(inArray(reviews.id, reviewIds));
        }
        if (bookingIds.length > 0) {
          await database.delete(bookings).where(inArray(bookings.id, bookingIds));
        }
        if (serviceIds.length > 0) {
          await database.delete(services).where(inArray(services.id, serviceIds));
        }
        if (categoryIds.length > 0) {
          await database
            .delete(categories)
            .where(inArray(categories.id, categoryIds));
        }
        if (addressIds.length > 0) {
          await database
            .delete(addresses)
            .where(inArray(addresses.id, addressIds));
        }
        if (userIds.length > 0) {
          await database.delete(users).where(inArray(users.id, userIds));
        }
      }
    } finally {
      if (closeDatabase) await closeDatabase();
    }
  });

  async function createCustomer(
    tag: string,
    avatarUrl: string | null = null,
  ): Promise<number> {
    const [result] = await database.insert(users).values({
      name: `Pelanggan Katalog QA ${tag}`,
      email: uniq('email') + '@example.invalid',
      passwordHash: 'hash-qa',
      phone: null,
      avatarUrl,
    });
    const id = Number(result.insertId);
    userIds.push(id);
    return id;
  }

  async function createCategory(
    tag: string,
    isActive = true,
  ): Promise<{ id: number; name: string }> {
    const name = uniq('cat');
    const [result] = await database.insert(categories).values({
      name,
      resource: 'services',
      description: null,
      iconUrl: null,
      isActive,
    });
    const id = Number(result.insertId);
    categoryIds.push(id);
    return { id, name };
  }

  async function createService(
    categoryId: number,
    tag: string,
    options: {
      name?: string;
      description?: string | null;
      price?: string;
      durationMinutes?: number;
      imageUrl?: string | null;
      isActive?: boolean;
    } = {},
  ): Promise<number> {
    const [result] = await database.insert(services).values({
      categoryId,
      name: options.name ?? uniq('svc'),
      slug: uniq('slug'),
      description: options.description ?? null,
      price: options.price ?? '100000',
      durationMinutes: options.durationMinutes ?? 60,
      imageUrl: options.imageUrl ?? null,
      isActive: options.isActive ?? true,
    });
    const id = Number(result.insertId);
    serviceIds.push(id);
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

  async function createBooking(
    customerId: number,
    serviceId: number,
    addressId: number,
    status: 'completed' | 'confirmed',
  ): Promise<number> {
    const [result] = await database.insert(bookings).values({
      bookingCode: bookingCode(),
      customerId,
      serviceId,
      addressId,
      scheduledDate: sql`'2026-12-12'`,
      scheduledStartTime: '09:00:00',
      // Kolom mandatory snapshot layanan: kirim eksplisit, bukan default.
      servicePrice: '100000',
      serviceDurationMinutes: 60,
      platformFee: '0',
      discountAmount: '0',
      totalAmount: '100000',
      status,
      completedAt: status === 'completed' ? new Date() : null,
    });
    const id = Number(result.insertId);
    bookingIds.push(id);
    return id;
  }

  async function createReview(
    bookingId: number,
    customerId: number,
    serviceId: number,
    rating: number,
    comment: string | null,
    createdAt?: Date,
  ): Promise<number> {
    const [result] = await database.insert(reviews).values({
      bookingId,
      customerId,
      serviceId,
      rating,
      comment,
      ...(createdAt ? { createdAt } : {}),
    });
    const id = Number(result.insertId);
    reviewIds.push(id);
    return id;
  }

  async function addPhoto(
    reviewId: number,
    photoUrl: string,
    sortOrder: number,
  ): Promise<void> {
    await database.insert(reviewPhotos).values({ reviewId, photoUrl, sortOrder });
  }

  async function addInclusion(
    serviceId: number,
    description: string,
    sortOrder: number,
  ): Promise<void> {
    await database
      .insert(serviceInclusions)
      .values({ serviceId, description, sortOrder });
  }

  it('list/find memfilter search+kategori+aktif layanan dan kategori, urut nama', async () => {
    const baselineIds = (
      await repo.listServices({ search: null, categoryId: null, activeOnly: false })
    ).map((item) => item.id);

    const active = await createCategory('list-active', true);
    const inactive = await createCategory('list-inactive', false);
    const alpha = await createService(active.id, 'alpha', {
      name: 'Alpha',
      price: '100000.50',
      durationMinutes: 60,
      description: 'Cuci dalam',
      imageUrl: '/uploads/alpha.png',
    });
    const bravo = await createService(active.id, 'bravo', {
      name: 'Bravo',
      isActive: false,
      description: null,
      imageUrl: null,
    });
    const charlie = await createService(inactive.id, 'charlie', {
      name: 'Charlie',
    });
    const delta = await createService(active.id, 'delta', { name: 'Delta' });

    const all = await repo.listServices({
      search: null,
      categoryId: null,
      activeOnly: false,
    });
    const fixtureIds = new Set([alpha, bravo, charlie, delta]);
    const fixtureNames = all
      .filter((item) => fixtureIds.has(item.id))
      .map((item) => item.name);

    // Hanya empat fixture yang diurutkan nama; baseline seed ikut terlihat.
    expect(fixtureNames).toEqual(['Alpha', 'Bravo', 'Charlie', 'Delta']);
    const allIds = all.map((item) => item.id);
    expect(new Set(allIds).size).toBe(allIds.length);
    expect(allIds).toEqual(
      expect.arrayContaining([...baselineIds, ...fixtureIds]),
    );
    expect(allIds).toHaveLength(baselineIds.length + fixtureIds.size);

    expect(
      (
        await repo.listServices({
          search: 'Alph',
          categoryId: null,
          activeOnly: false,
        })
      ).map((item) => item.name),
    ).toEqual(['Alpha']);
    expect(
      await repo.listServices({
        search: 'tidak-ada',
        categoryId: null,
        activeOnly: false,
      }),
    ).toEqual([]);

    expect(
      (
        await repo.listServices({
          search: null,
          categoryId: active.id,
          activeOnly: false,
        })
      ).map((item) => item.name),
    ).toEqual(['Alpha', 'Bravo', 'Delta']);
    expect(
      (
        await repo.listServices({
          search: null,
          categoryId: inactive.id,
          activeOnly: false,
        })
      ).map((item) => item.name),
    ).toEqual(['Charlie']);

    const activeOnlyServices = await repo.listServices({
      search: null,
      categoryId: null,
      activeOnly: true,
    });
    expect(
      activeOnlyServices
        .filter((item) => fixtureIds.has(item.id))
        .map((item) => item.name),
    ).toEqual(['Alpha', 'Delta']);
    expect(
      (
        await repo.listServices({
          search: null,
          categoryId: active.id,
          activeOnly: true,
        })
      ).map((item) => item.name),
    ).toEqual(['Alpha', 'Delta']);
    expect(
      await repo.listServices({
        search: null,
        categoryId: inactive.id,
        activeOnly: true,
      }),
    ).toEqual([]);

    // search dan categoryId bersifat AND, bukan OR.
    expect(
      await repo.listServices({
        search: 'Bravo',
        categoryId: inactive.id,
        activeOnly: false,
      }),
    ).toEqual([]);

    const alphaDto = all.find((item) => item.id === alpha);
    expect(alphaDto).toMatchObject({
      id: alpha,
      categoryId: active.id,
      categoryName: active.name,
      name: 'Alpha',
      description: 'Cuci dalam',
      price: 100000.5,
      durationMinutes: 60,
      imageUrl: '/uploads/alpha.png',
      isActive: 1,
    });
    expect(alphaDto?.price).toBeTypeOf('number');
    expect(alphaDto?.isActive).toBeTypeOf('number');
    expect(alphaDto?.createdAt).toBeInstanceOf(Date);
    expect(alphaDto?.updatedAt).toBeInstanceOf(Date);

    expect(all.find((item) => item.id === bravo)).toMatchObject({
      isActive: 0,
      description: null,
      imageUrl: null,
    });

    expect(await repo.findService(alpha, false)).toMatchObject({
      id: alpha,
      name: 'Alpha',
      isActive: 1,
    });
    expect(await repo.findService(bravo, false)).toMatchObject({
      id: bravo,
      isActive: 0,
    });
    expect(await repo.findService(bravo, true)).toBeNull();
    expect(await repo.findService(charlie, true)).toBeNull();
    expect(await repo.findService(999_999_999, false)).toBeNull();
    expect(delta).toBeGreaterThan(0);
  });

  it('findInclusions berurut sortOrder lalu id dan kosong tanpa fasilitas', async () => {
    const category = await createCategory('inclusions');
    const withInclusions = await createService(category.id, 'incl');
    const empty = await createService(category.id, 'incl-empty');

    await addInclusion(withInclusions, 'Dua', 2);
    await addInclusion(withInclusions, 'Satu', 0);
    await addInclusion(withInclusions, 'Tiga', 1);

    const inclusions = await repo.findInclusions(withInclusions);
    expect(inclusions.map((item) => item.description)).toEqual([
      'Satu',
      'Tiga',
      'Dua',
    ]);
    expect(inclusions.map((item) => item.sortOrder)).toEqual([0, 1, 2]);
    expect(
      inclusions.every((item) => item.id > 0 && typeof item.id === 'number'),
    ).toBe(true);

    expect(await repo.findInclusions(empty)).toEqual([]);
  });

  it('findReviewStats hanya menghitung booking completed dan nol tanpa data', async () => {
    const emptyCategory = await createCategory('stats-empty');
    const empty = await createService(emptyCategory.id, 'stats-empty');
    expect(await repo.findReviewStats(empty)).toEqual({
      rating: null,
      reviewCount: 0,
      satisfactionPercentage: 0,
    });

    const customer = await createCustomer('stats');
    const address = await createAddress(customer);
    const mixedCategory = await createCategory('stats-mixed');
    const mixed = await createService(mixedCategory.id, 'stats-mixed');
    const completedA = await createBooking(customer, mixed, address, 'completed');
    const completedB = await createBooking(customer, mixed, address, 'completed');
    const confirmed = await createBooking(customer, mixed, address, 'confirmed');
    await createReview(completedA, customer, mixed, 5, 'Bagus');
    await createReview(completedB, customer, mixed, 3, 'Cukup');
    await createReview(confirmed, customer, mixed, 1, 'Belum selesai');

    expect(await repo.findReviewStats(mixed)).toEqual({
      rating: 4,
      reviewCount: 2,
      satisfactionPercentage: 50,
    });

    const confirmedCategory = await createCategory('stats-confirmed');
    const onlyConfirmed = await createService(
      confirmedCategory.id,
      'stats-confirmed',
    );
    const confirmedBooking = await createBooking(
      customer,
      onlyConfirmed,
      address,
      'confirmed',
    );
    await createReview(confirmedBooking, customer, onlyConfirmed, 2, 'Belum');
    expect(await repo.findReviewStats(onlyConfirmed)).toEqual({
      rating: null,
      reviewCount: 0,
      satisfactionPercentage: 0,
    });
  });

  it('findSummary mempertahankan urutan dan duplikat input serta mengisi ID hilang', async () => {
    const customer = await createCustomer('summary');
    const address = await createAddress(customer);
    const category = await createCategory('summary');
    const withReviews = await createService(category.id, 'summary-reviews');
    const ordersOnly = await createService(category.id, 'summary-orders');
    const idle = await createService(category.id, 'summary-idle');

    const first = await createBooking(customer, withReviews, address, 'completed');
    const second = await createBooking(customer, withReviews, address, 'completed');
    await createReview(first, customer, withReviews, 5, 'Lima');
    await createBooking(customer, ordersOnly, address, 'completed');

    const summary = await repo.findSummary([
      withReviews,
      ordersOnly,
      withReviews,
      999_999_999,
      idle,
    ]);
    expect(summary).toEqual([
      { serviceId: withReviews, rating: 5, reviewCount: 1, orderCount: 2 },
      { serviceId: ordersOnly, rating: null, reviewCount: 0, orderCount: 1 },
      { serviceId: withReviews, rating: 5, reviewCount: 1, orderCount: 2 },
      { serviceId: 999_999_999, rating: null, reviewCount: 0, orderCount: 0 },
      { serviceId: idle, rating: null, reviewCount: 0, orderCount: 0 },
    ]);
    expect(await repo.findSummary([])).toEqual([]);
    expect(second).toBeGreaterThan(0);
  });

  it('listReviews hanya completed, foto berurut, pagination, dan tanggal ISO', async () => {
    const category = await createCategory('reviews');
    const service = await createService(category.id, 'reviews');
    const customer = await createCustomer('reviews-a', '/uploads/avatars/a.png');
    const address = await createAddress(customer);

    const older = await createBooking(customer, service, address, 'completed');
    const newer = await createBooking(customer, service, address, 'completed');
    const confirmed = await createBooking(customer, service, address, 'confirmed');
    const olderReview = await createReview(
      older,
      customer,
      service,
      5,
      'Lima',
      new Date('2026-01-01T00:00:00Z'),
    );
    await createReview(
      newer,
      customer,
      service,
      4,
      null,
      new Date('2026-01-02T00:00:00Z'),
    );
    await createReview(
      confirmed,
      customer,
      service,
      1,
      'Belum selesai',
      new Date('2026-01-03T00:00:00Z'),
    );

    // sortOrder 0 diikat id: a dipasukkan sebelum d.
    await addPhoto(olderReview, '/uploads/review-photos/c.jpg', 2);
    await addPhoto(olderReview, '/uploads/review-photos/a.jpg', 0);
    await addPhoto(olderReview, '/uploads/review-photos/d.jpg', 0);
    await addPhoto(olderReview, '/uploads/review-photos/b.jpg', 1);

    const page1 = await repo.listReviews(service, 1, 1);
    expect(page1).toHaveLength(1);
    expect(page1[0]).toMatchObject({
      rating: 4,
      comment: '',
      name: `Pelanggan Katalog QA reviews-a`,
      avatarUrl: '/uploads/avatars/a.png',
      photos: [],
    });
    expect(page1[0]?.id).toBeTypeOf('string');

    const page2 = await repo.listReviews(service, 2, 1);
    expect(page2).toHaveLength(1);
    expect(page2[0]).toMatchObject({
      id: String(olderReview),
      rating: 5,
      comment: 'Lima',
      avatarUrl: '/uploads/avatars/a.png',
      photos: [
        '/uploads/review-photos/a.jpg',
        '/uploads/review-photos/d.jpg',
        '/uploads/review-photos/b.jpg',
        '/uploads/review-photos/c.jpg',
      ],
    });

    const all = await repo.listReviews(service, 1, 10);
    expect(all.map((item) => item.rating)).toEqual([4, 5]);
    expect(all).toHaveLength(2);
    for (const review of all) {
      expect(review.createdAt).toBe(new Date(review.createdAt).toISOString());
    }
  });

  it('insertService menulis slug dan kolom nullable lalu terbaca DTO', async () => {
    const category = await createCategory('insert');
    const slug = uniq('slug');
    const id = await repo.insertService({
      categoryId: category.id,
      name: uniq('layanan'),
      slug,
      description: null,
      price: 12345.67,
      durationMinutes: 90,
      imageUrl: null,
      isActive: true,
    });
    serviceIds.push(id);

    const found = await repo.findService(id, false);
    expect(found).toMatchObject({
      id,
      categoryId: category.id,
      categoryName: category.name,
      price: 12345.67,
      durationMinutes: 90,
      description: null,
      imageUrl: null,
      isActive: 1,
    });
    expect(found?.createdAt).toBeInstanceOf(Date);

    const [row] = await database
      .select({ slug: services.slug, price: services.price })
      .from(services)
      .where(eq(services.id, id))
      .limit(1);
    expect(row?.slug).toBe(slug);
    expect(Number(row?.price)).toBe(12345.67);

    const inactive = await repo.insertService({
      categoryId: category.id,
      name: uniq('layanan'),
      slug: uniq('slug'),
      description: 'Ada deskripsi',
      price: 500,
      durationMinutes: 30,
      imageUrl: '/uploads/x.png',
      isActive: false,
    });
    serviceIds.push(inactive);
    expect(await repo.findService(inactive, false)).toMatchObject({
      id: inactive,
      description: 'Ada deskripsi',
      imageUrl: '/uploads/x.png',
      isActive: 0,
    });
  });

  it('updateService partial, null, false, kosong, dan notfound', async () => {
    const category = await createCategory('update');
    const id = await createService(category.id, 'update', {
      name: 'Nama Lama',
      description: 'Lama',
      price: '1000',
      imageUrl: '/uploads/lama.png',
      isActive: true,
    });

    expect(await repo.updateService(id, { price: 2500, name: 'Nama Baru' })).toBe(
      true,
    );
    expect(await repo.findService(id, false)).toMatchObject({
      name: 'Nama Baru',
      price: 2500,
      description: 'Lama',
      imageUrl: '/uploads/lama.png',
      isActive: 1,
    });

    expect(
      await repo.updateService(id, { description: null, imageUrl: null }),
    ).toBe(true);
    expect(await repo.findService(id, false)).toMatchObject({
      description: null,
      imageUrl: null,
    });

    expect(await repo.updateService(id, { isActive: false })).toBe(true);
    expect((await repo.findService(id, false))?.isActive).toBe(0);

    const beforeEmpty = await repo.findService(id, false);
    expect(await repo.updateService(id, {})).toBe(true);
    const afterEmpty = await repo.findService(id, false);
    expect(afterEmpty).toEqual(beforeEmpty);
    expect(afterEmpty?.updatedAt.getTime()).toBe(
      beforeEmpty?.updatedAt.getTime(),
    );

    const beforeSame = await repo.findService(id, false);
    expect(await repo.updateService(id, { price: 2500 })).toBe(true);
    expect((await repo.findService(id, false))?.updatedAt.getTime()).toBe(
      beforeSame?.updatedAt.getTime(),
    );

    expect(await repo.updateService(999_999_999, {})).toBe(false);
    expect(await repo.updateService(999_999_999, { name: 'Tidak Ada' })).toBe(
      false,
    );
  });

  it('membaca gambar kategori Kamar & Kos dari daftar dan detail layanan', async () => {
    const category = await createCategory('kamar-kos-icon');
    const id = await createService(category.id, 'category-icon');
    const icon = '/uploads/catalog-optimized/aabbcc.webp';
    await database.update(categories).set({ iconUrl: icon }).where(eq(categories.id, category.id));
    const list = await repo.listServices({ categoryId: category.id, activeOnly: true, search: null });
    expect(list).toContainEqual(expect.objectContaining({ id, categoryIconUrl: icon }));
    expect(await repo.findService(id, true)).toMatchObject({ categoryIconUrl: icon });
  });

  it('menghapus layanan kosong dan mengarsipkan layanan yang punya riwayat pesanan', async () => {
    const category = await createCategory('delete');
    const withInclusions = await createService(category.id, 'delete-incl');
    await addInclusion(withInclusions, 'Fasilitas', 0);
    expect(await repo.findInclusions(withInclusions)).toHaveLength(1);

    expect(await repo.deleteService(withInclusions)).toBe(true);
    expect(await repo.findService(withInclusions, false)).toBeNull();
    expect(await repo.findInclusions(withInclusions)).toEqual([]);
    expect(await repo.deleteService(withInclusions)).toBe(false);

    const withBooking = await createService(category.id, 'delete-fk');
    const customer = await createCustomer('delete-fk');
    const address = await createAddress(customer);
    const bookingId = await createBooking(
      customer,
      withBooking,
      address,
      'completed',
    );

    const [bookingRow] = await database
      .select({
        code: bookings.bookingCode,
        price: bookings.servicePrice,
        duration: bookings.serviceDurationMinutes,
      })
      .from(bookings)
      .where(eq(bookings.id, bookingId))
      .limit(1);
    expect(bookingRow?.code).toHaveLength(32);
    expect(Number(bookingRow?.price)).toBe(100000);
    expect(Number(bookingRow?.duration)).toBe(60);

    const { deletePlatformService, findPlatformService, listPlatformServices } =
      await import('../src/services/platform-service.service.js');
    expect(await deletePlatformService(withBooking)).toBe(true);
    expect(await findPlatformService(withBooking)).toBeNull();
    expect((await listPlatformServices()).some(({ id }) => id === String(withBooking))).toBe(false);
    expect(await repo.findService(withBooking, false)).toBeNull();
    expect(await repo.findService(withBooking, true)).toBeNull();
    expect(await repo.updateService(withBooking, { isActive: true })).toBe(false);
    expect(await repo.deleteService(withBooking)).toBe(false);
    const [retained] = await database.select({
      serviceId: bookings.serviceId,
      price: bookings.servicePrice,
    }).from(bookings).where(eq(bookings.id, bookingId));
    expect(retained?.serviceId).toBe(withBooking);
    expect(Number(retained?.price)).toBe(100000);
  });
});
