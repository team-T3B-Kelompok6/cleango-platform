import { randomUUID } from 'node:crypto';
import type { Pool } from 'mysql2/promise';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

const stamp = Date.now();
const suite = describe.skipIf(process.env.RUN_DB_TESTS !== '1');

function uniq(tag: string): string {
  return `qa-ps-${tag}-${stamp}-${randomUUID().slice(0, 8)}`;
}

type DatabaseModule = typeof import('../src/config/database.js');
type ServicesModel = typeof import('../src/models/services.js');
type ServiceCategoriesModel = typeof import('../src/models/service-categories.js');
type ServiceInclusionsModel = typeof import('../src/models/service-inclusions.js');
type RepositoryModule = typeof import('../src/repositories/platform-service.repository.js');
type ServiceModule = typeof import('../src/services/platform-service.service.js');
type PlatformServiceInput = import('../src/types/platform-service.js').PlatformServiceInput;

suite('platform service repository database', () => {
  let database: DatabaseModule['database'];
  let db: DatabaseModule['db'];
  let services: ServicesModel['services'];
  let serviceCategories: ServiceCategoriesModel['serviceCategories'];
  let serviceInclusions: ServiceInclusionsModel['serviceInclusions'];
  let repo: ReturnType<RepositoryModule['createPlatformServiceRepository']>;
  let service: ServiceModule;
  let closeDatabase: (() => Promise<void>) | null = null;
  let qaVerified = false;

  const categoryIds: number[] = [];
  const serviceIds: number[] = [];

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

  beforeAll(async () => {
    // Env QA divalidasi dulu; import runtime baru dilakukan setelah lolos.
    readQaConfig();

    const databaseModule = await import('../src/config/database.js');
    const servicesModule = await import('../src/models/services.js');
    const serviceCategoriesModule = await import(
      '../src/models/service-categories.js'
    );
    const serviceInclusionsModule = await import(
      '../src/models/service-inclusions.js'
    );
    const repositoryModule = await import(
      '../src/repositories/platform-service.repository.js'
    );
    const serviceModule = await import('../src/services/platform-service.service.js');

    database = databaseModule.database;
    db = databaseModule.db;
    services = servicesModule.services;
    serviceCategories = serviceCategoriesModule.serviceCategories;
    serviceInclusions = serviceInclusionsModule.serviceInclusions;
    repo = repositoryModule.createPlatformServiceRepository(database);
    service = serviceModule;
    closeDatabase = databaseModule.closeDatabase;

    // Satu koneksi yang sama membuktikan instance QA; DML baru sah setelah ini.
    await assertQaInstance(database.$client as Pool);
    qaVerified = true;
  });

  afterAll(async () => {
    try {
      if (qaVerified && db) {
        // Urutan FK: layanan dulu (inclusions ikut cascade), baru kategori.
        if (serviceIds.length > 0) {
          await db.delete(services).where(inArray(services.id, serviceIds));
        }
        if (categoryIds.length > 0) {
          await db
            .delete(serviceCategories)
            .where(inArray(serviceCategories.id, categoryIds));
        }
      }
    } finally {
      if (closeDatabase) await closeDatabase();
    }
  });

  function input(overrides: Partial<PlatformServiceInput> = {}): PlatformServiceInput {
    return {
      name: uniq('layanan'),
      category: 'Kategori Tidak Ada',
      duration: '2 jam',
      durationMinutes: 120,
      price: 100000,
      description: 'Deskripsi QA',
      imageUrl: null,
      active: true,
      features: [],
      ...overrides,
    };
  }

  async function createCategory(
    name: string,
    resource: 'services' | 'faqs' = 'services',
    isActive = true,
  ): Promise<{ id: number; name: string }> {
    const [result] = await db.insert(serviceCategories).values({
      name,
      resource,
      description: null,
      iconUrl: null,
      isActive,
    });
    return { id: trackCategory(Number(result.insertId)), name };
  }

  async function insertRawService(
    categoryId: number,
    options: {
      name?: string;
      durationLabel?: string | null;
      durationMinutes?: number;
      price?: string;
      description?: string | null;
      imageUrl?: string | null;
      isActive?: boolean;
      createdAt?: Date;
    } = {},
  ): Promise<number> {
    const [result] = await db.insert(services).values({
      categoryId,
      name: options.name ?? uniq('svc'),
      slug: uniq('slug'),
      description: options.description ?? null,
      price: options.price ?? '0',
      durationMinutes: options.durationMinutes ?? 60,
      durationLabel: options.durationLabel ?? null,
      imageUrl: options.imageUrl ?? null,
      isActive: options.isActive ?? true,
      ...(options.createdAt ? { createdAt: options.createdAt } : {}),
    });
    return trackService(Number(result.insertId));
  }

  async function addFeature(
    serviceId: number,
    description: string,
    sortOrder: number,
  ): Promise<void> {
    await db
      .insert(serviceInclusions)
      .values({ serviceId, description, sortOrder });
  }

  async function countServicesWithName(name: string): Promise<number> {
    const rows = await db
      .select({ total: sql<number>`COUNT(*)` })
      .from(services)
      .where(eq(services.name, name));
    return Number(rows[0]?.total ?? 0);
  }

  it('proyeksi DTO, fasilitas berurutan, dan filter search/aktif/harga/waktu', async () => {
    const category = await createCategory(uniq('cat'));
    const alpha = await insertRawService(category.id, {
      name: 'Alpha',
      durationLabel: '2 jam',
      durationMinutes: 120,
      price: '100000',
      description: 'Cuci dalam',
      imageUrl: '/uploads/alpha.png',
      createdAt: new Date('2026-01-01T00:00:00Z'),
    });
    await addFeature(alpha, 'Dua', 2);
    await addFeature(alpha, 'Satu', 1);

    const bravo = await insertRawService(category.id, {
      name: 'Bravo',
      durationLabel: null,
      durationMinutes: 90,
      price: '50000',
      description: null,
      isActive: false,
      createdAt: new Date('2026-01-02T00:00:00Z'),
    });

    const all = await service.listPlatformServices({});
    const alphaDto = all.find((item) => item.id === String(alpha));
    const bravoDto = all.find((item) => item.id === String(bravo));

    expect(alphaDto).toMatchObject({
      name: 'Alpha',
      category: category.name,
      duration: '2 jam',
      price: 100000,
      description: 'Cuci dalam',
      imageUrl: '/uploads/alpha.png',
      active: true,
    });
    expect(alphaDto?.features).toEqual(['Satu', 'Dua']);
    expect(bravoDto).toMatchObject({
      name: 'Bravo',
      duration: '90 menit',
      price: 50000,
      description: '',
      imageUrl: null,
      active: false,
    });

    expect((await service.findPlatformService(alpha))?.features).toEqual([
      'Satu',
      'Dua',
    ]);
    expect(await service.findPlatformService(999_999_999)).toBeNull();

    expect(
      (await service.listPlatformServices({ search: 'Bravo' })).map(
        (item) => item.name,
      ),
    ).toEqual(['Bravo']);
    expect(
      (await service.listPlatformServices({ search: 'Cuci' })).map(
        (item) => item.name,
      ),
    ).toEqual(['Alpha']);
    expect(await service.listPlatformServices({ search: 'tidak-ada' })).toEqual(
      [],
    );

    expect(
      (await service.listPlatformServices({ activeOnly: true })).map(
        (item) => item.id,
      ),
    ).toContain(String(alpha));
    expect(
      (await service.listPlatformServices({ activeOnly: true })).map(
        (item) => item.id,
      ),
    ).not.toContain(String(bravo));

    expect(
      (await service.listPlatformServices({ sort: 'price' }))
        .filter((item) => [String(alpha), String(bravo)].includes(item.id))
        .map((item) => item.name),
    ).toEqual(['Bravo', 'Alpha']);
    expect(
      (await service.listPlatformServices({ sort: 'newest' }))
        .filter((item) => [String(alpha), String(bravo)].includes(item.id))
        .map((item) => item.name),
    ).toEqual(['Bravo', 'Alpha']);
  });

  it('filter kategori nama dan urutan kategori', async () => {
    const first = await createCategory(`A-${uniq('cat-a')}`);
    const second = await createCategory(`B-${uniq('cat-b')}`);
    const firstService = await insertRawService(first.id, { name: 'Alpha' });
    const secondService = await insertRawService(second.id, { name: 'Bravo' });

    expect(
      (await service.listPlatformServices({ category: first.name })).map(
        (item) => item.id,
      ),
    ).toEqual([String(firstService)]);
    expect(await service.listPlatformServices({ category: uniq('kosong') })).toEqual(
      [],
    );

    const sorted = await service.listPlatformServices({ sort: 'category' });
    const ours = sorted.filter((item) =>
      [String(firstService), String(secondService)].includes(item.id),
    );
    expect(ours.map((item) => item.name)).toEqual(['Alpha', 'Bravo']);
  });

  it('insert menulis slug, fasilitas, dan menolak kategori non-services/nonaktif', async () => {
    const category = await createCategory(uniq('insert'));
    const created = await service.insertPlatformService(
      input({
        name: 'Layanan Baru',
        category: category.name,
        duration: '90 menit',
        durationMinutes: 90,
        price: 12345.67,
        description: 'Desc',
        imageUrl: '/uploads/baru.png',
        features: ['Satu', 'Dua'],
      }),
    );
    trackService(Number(created.id));

    expect(created).toMatchObject({
      name: 'Layanan Baru',
      category: category.name,
      duration: '90 menit',
      price: 12345.67,
      description: 'Desc',
      imageUrl: '/uploads/baru.png',
      active: true,
    });
    expect(created.features).toEqual(['Satu', 'Dua']);

    const [row] = await db
      .select({ slug: services.slug })
      .from(services)
      .where(eq(services.id, Number(created.id)))
      .limit(1);
    expect(row?.slug.startsWith('layanan-baru-')).toBe(true);

    const faq = await createCategory(uniq('faq'), 'faqs');
    const inactive = await createCategory(uniq('inactive'), 'services', false);
    await expect(
      service.insertPlatformService(input({ category: faq.name })),
    ).rejects.toThrow('CATEGORY_NOT_FOUND');
    await expect(
      service.insertPlatformService(input({ category: inactive.name })),
    ).rejects.toThrow('CATEGORY_NOT_FOUND');
  });

  it('rollback nyata: kegagalan fasilitas ganda menghapus baris layanan', async () => {
    const category = await createCategory(uniq('rollback'));
    const name = uniq('rollback-service');

    await expect(
      service.insertPlatformService(
        input({
          name,
          category: category.name,
          features: ['Duplikat', 'Duplikat'],
        }),
      ),
    ).rejects.toThrow();

    expect(await countServicesWithName(name)).toBe(0);
  });

  it('update sebagian, null eksplisit, notfound, dan kategori gagal tanpa perubahan', async () => {
    const category = await createCategory(uniq('update'));
    const created = await service.insertPlatformService(
      input({
        name: uniq('update'),
        category: category.name,
        duration: '1 jam',
        durationMinutes: 60,
        price: 1000,
        description: 'Lama',
        imageUrl: '/uploads/lama.png',
        features: ['Lama'],
      }),
    );
    const id = trackService(Number(created.id));

    const updated = await service.updatePlatformService(id, {
      description: 'Baru',
      imageUrl: null,
      features: ['Baru 1', 'Baru 2'],
      active: false,
    });

    expect(updated).toMatchObject({
      id: String(id),
      name: created.name,
      category: category.name,
      duration: '1 jam',
      price: 1000,
      description: 'Baru',
      imageUrl: null,
      active: false,
    });
    expect(updated?.features).toEqual(['Baru 1', 'Baru 2']);

    const touched = await service.updatePlatformService(id, { price: 2500 });
    expect(touched).toMatchObject({
      price: 2500,
      description: 'Baru',
      imageUrl: null,
      active: false,
    });
    expect(touched?.features).toEqual(['Baru 1', 'Baru 2']);

    const renamed = await service.updatePlatformService(id, {
      duration: '3 jam',
      durationMinutes: 180,
    });
    expect(renamed?.duration).toBe('3 jam');

    expect(
      await service.updatePlatformService(999_999_999, { name: 'X' }),
    ).toBeNull();

    const faq = await createCategory(uniq('update-faq'), 'faqs');
    await expect(
      service.updatePlatformService(id, { category: faq.name }),
    ).rejects.toThrow('CATEGORY_NOT_FOUND');

    const afterFailure = await service.findPlatformService(id);
    expect(afterFailure?.category).toBe(category.name);
    expect(afterFailure?.description).toBe('Baru');

    const movedCategory = await createCategory(uniq('update-moved'));
    const moved = await service.updatePlatformService(id, {
      category: movedCategory.name,
    });
    expect(moved?.category).toBe(movedCategory.name);
  });

  it('delete mengembalikan true lalu false dan find null', async () => {
    const category = await createCategory(uniq('delete'));
    const created = await service.insertPlatformService(
      input({ name: uniq('delete'), category: category.name }),
    );
    const id = trackService(Number(created.id));

    expect(await service.deletePlatformService(id)).toBe(true);
    expect(await service.findPlatformService(id)).toBeNull();
    expect(await service.deletePlatformService(id)).toBe(false);
  });

  it('repository langsung membaca DTO yang sama', async () => {
    const category = await createCategory(uniq('repo'));
    const id = await insertRawService(category.id, {
      name: 'Repo Langsung',
      durationLabel: '45 menit',
      durationMinutes: 45,
      price: '75000',
      description: 'Repo',
    });

    const found = await repo.findPlatformService(id);
    expect(found).toMatchObject({
      id: String(id),
      name: 'Repo Langsung',
      category: category.name,
      duration: '45 menit',
      price: 75000,
      description: 'Repo',
      features: [],
    });
    expect(await repo.existsService(id)).toBe(true);
    expect(await repo.existsService(999_999_999)).toBe(false);
    expect(await repo.deleteService(id)).toBe(true);
    expect(await repo.deleteService(id)).toBe(false);
  });
});
