import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'mysql2/promise';
import { eq, inArray } from 'drizzle-orm';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

type CategoryRepository = typeof import('../src/repositories/category.repository.js');
type CategoryService = typeof import('../src/services/category.service.js');
type DatabaseModule = typeof import('../src/config/database.js');
type ServiceCategoriesModel = typeof import('../src/models/service-categories.js');
type FaqsModel = typeof import('../src/models/faqs.js');

const CATEGORY_KEYS = [
  'id',
  'name',
  'resource',
  'description',
  'icon',
  'isActive',
  'createdAt',
  'updatedAt',
];

const stamp = Date.now();
const suite = describe.skipIf(process.env.RUN_DB_TESTS !== '1');

function uniqName(tag: string): string {
  return `qa-cat-${tag}-${stamp}-${Math.random().toString(36).slice(2, 8)}`;
}

function uniqQuestion(tag: string): string {
  return `qa-cat-faq-${tag}-${stamp}-${Math.random().toString(36).slice(2, 8)}`;
}

suite('category repository QA (RUN_DB_TESTS=1)', () => {
  let database: DatabaseModule['database'];
  let db: DatabaseModule['db'];
  let repo: CategoryRepository;
  let service: CategoryService;
  let serviceCategories: ServiceCategoriesModel['serviceCategories'];
  let faqs: FaqsModel['faqs'];
  let closeDatabase: (() => Promise<void>) | null = null;
  let qaVerified = false;
  const categoryIds: number[] = [];
  const faqIds: number[] = [];

  function trackCategory(id: number): void {
    categoryIds.push(Number(id));
  }

  function trackFaq(id: number | string): void {
    faqIds.push(Number(id));
  }

  beforeAll(async () => {
    // Env QA divalidasi dulu; import runtime baru setelah lolos.
    readQaConfig();

    const databaseModule = await import('../src/config/database.js');
    const serviceCategoriesModule = await import(
      '../src/models/service-categories.js'
    );
    const faqsModule = await import('../src/models/faqs.js');

    database = databaseModule.database;
    db = databaseModule.db;
    serviceCategories = serviceCategoriesModule.serviceCategories;
    faqs = faqsModule.faqs;
    closeDatabase = databaseModule.closeDatabase;

    // Satu koneksi yang sama membuktikan instance QA; DML baru sah setelah ini.
    await assertQaInstance(database.$client as Pool);
    qaVerified = true;

    repo = await import('../src/repositories/category.repository.js');
    service = await import('../src/services/category.service.js');
  });

  afterAll(async () => {
    try {
      if (qaVerified && db) {
        // FAQ dulu, lalu kategori; hanya ID fixture milik suite.
        if (faqIds.length > 0)
          await db.delete(faqs).where(inArray(faqs.id, faqIds));
        if (categoryIds.length > 0)
          await db
            .delete(serviceCategories)
            .where(inArray(serviceCategories.id, categoryIds));
      }
    } finally {
      if (closeDatabase) await closeDatabase();
    }
  });

  it('insert lalu find: DTO delapan kolom, default services, isActive number', async () => {
    const created = await service.insertCategory({
      name: uniqName('dto'),
      description: 'Deskripsi QA',
      icon: 'ikon-qa',
      isActive: true,
    });
    trackCategory(created.id);

    expect(Object.keys(created).sort()).toEqual([...CATEGORY_KEYS].sort());
    expect(typeof created.id).toBe('number');
    expect(created.resource).toBe('services');
    expect(created.isActive).toBe(1);
    expect(created.description).toBe('Deskripsi QA');
    expect(created.icon).toBe('ikon-qa');
    expect(created.createdAt).toBeInstanceOf(Date);
    expect(created.updatedAt).toBeInstanceOf(Date);

    const found = await service.findCategoryById(created.id, false);
    expect(found).toEqual(created);
  });

  it('insert repository menghasilkan ID; resource faqs dan isActive false tetap 0', async () => {
    const id = await repo.insertCategory(
      {
        name: uniqName('repo-faq'),
        description: null,
        icon: null,
        isActive: false,
      },
      'faqs',
    );
    trackCategory(id);
    expect(id).toBeGreaterThan(0);

    const found = await service.findCategoryById(id, false);
    expect(found?.resource).toBe('faqs');
    expect(found?.isActive).toBe(0);
  });

  it('findCategories memisah resource services/faqs dan activeOnly', async () => {
    const serviceCat = await service.insertCategory({
      name: uniqName('svc'),
      description: null,
      icon: null,
      isActive: true,
    });
    const faqCat = await service.insertCategory(
      {
        name: uniqName('faq'),
        description: null,
        icon: null,
        isActive: true,
      },
      'faqs',
    );
    const inactive = await service.insertCategory({
      name: uniqName('inactive'),
      description: null,
      icon: null,
      isActive: false,
    });
    trackCategory(serviceCat.id);
    trackCategory(faqCat.id);
    trackCategory(inactive.id);

    const services = await service.findCategories(false, 'services');
    const faqs = await service.findCategories(false, 'faqs');
    const activeServices = await service.findCategories(true, 'services');
    const serviceIds = services.map((row) => row.id);
    const faqIds = faqs.map((row) => row.id);
    const activeIds = activeServices.map((row) => row.id);

    expect(serviceIds).toContain(serviceCat.id);
    expect(serviceIds).toContain(inactive.id);
    expect(serviceIds).not.toContain(faqCat.id);
    expect(faqIds).toContain(faqCat.id);
    expect(faqIds).not.toContain(serviceCat.id);
    expect(activeIds).toContain(serviceCat.id);
    expect(activeIds).not.toContain(inactive.id);
    expect(inactive.isActive).toBe(0);
  });

  it('findCategoryById: missing null, inactive tertutup activeOnly', async () => {
    const inactive = await service.insertCategory({
      name: uniqName('find-inactive'),
      description: null,
      icon: null,
      isActive: false,
    });
    trackCategory(inactive.id);

    expect(await service.findCategoryById(999_999_999, false)).toBeNull();
    expect(await service.findCategoryById(inactive.id, false)).not.toBeNull();
    expect(await service.findCategoryById(inactive.id, true)).toBeNull();
  });

  it('update partial: absent dipertahankan, null eksplisit, false jadi 0, string kosong, empty object sah', async () => {
    const created = await service.insertCategory({
      name: 'Nama Asli',
      description: 'Deskripsi Asli',
      icon: 'ikon-asli',
      isActive: true,
    });
    trackCategory(created.id);

    const nulled = await service.updateCategoryById(created.id, {
      description: null,
      icon: null,
      isActive: false,
    });
    expect(nulled).not.toBeNull();
    expect(nulled?.name).toBe('Nama Asli');
    expect(nulled?.description).toBeNull();
    expect(nulled?.icon).toBeNull();
    expect(nulled?.isActive).toBe(0);

    const absent = await service.updateCategoryById(created.id, {
      name: 'Nama Baru',
    });
    expect(absent).not.toBeNull();
    expect(absent?.name).toBe('Nama Baru');
    expect(absent?.description).toBeNull();
    expect(absent?.icon).toBeNull();
    expect(absent?.isActive).toBe(0);

    const empty = await service.updateCategoryById(created.id, {});
    expect(empty).not.toBeNull();
    expect(empty?.name).toBe('Nama Baru');
    expect(empty?.description).toBeNull();
    expect(empty?.icon).toBeNull();
    expect(empty?.isActive).toBe(0);

    const blanks = await service.updateCategoryById(created.id, {
      description: '',
      icon: '',
    });
    expect(blanks).not.toBeNull();
    expect(blanks?.name).toBe('Nama Baru');
    expect(blanks?.description).toBe('');
    expect(blanks?.icon).toBe('');
    expect(blanks?.isActive).toBe(0);

    expect(
      await repo.updateCategoryById(created.id, { isActive: true }),
    ).toBe(true);
    expect(await repo.updateCategoryById(999_999_999, { name: 'x' })).toBe(
      false,
    );
    expect(
      await service.updateCategoryById(999_999_999, { name: 'x' }),
    ).toBeNull();
  });

  it('delete menghapus baris sendiri lalu idempotent false', async () => {
    const victim = await service.insertCategory({
      name: uniqName('delete'),
      description: null,
      icon: null,
      isActive: true,
    });
    trackCategory(victim.id);

    expect(await service.deleteCategoryById(victim.id)).toBe(true);
    expect(await service.findCategoryById(victim.id, false)).toBeNull();
    expect(await service.deleteCategoryById(victim.id)).toBe(false);
    expect(await service.deleteCategoryById(999_999_999)).toBe(false);
  });

  it('listFaqCategoryNames hanya FAQ aktif dan urut name ASC', async () => {
    const first = uniqName('faq-a');
    const second = uniqName('faq-b');
    const inactive = uniqName('faq-inactive');
    const firstCat = await service.insertCategory(
      { name: first, description: null, icon: null, isActive: true },
      'faqs',
    );
    const secondCat = await service.insertCategory(
      { name: second, description: null, icon: null, isActive: true },
      'faqs',
    );
    const inactiveCat = await service.insertCategory(
      { name: inactive, description: null, icon: null, isActive: false },
      'faqs',
    );
    trackCategory(firstCat.id);
    trackCategory(secondCat.id);
    trackCategory(inactiveCat.id);

    const names = await service.listFaqCategoryNames();
    expect(names).toContain(first);
    expect(names).toContain(second);
    expect(names).not.toContain(inactive);
    expect(names.indexOf(first)).toBeLessThan(names.indexOf(second));
  });

  it('count dan rename FAQ ikut nama kategori; rename sama no-op', async () => {
    const oldName = uniqName('rename-old');
    const newName = uniqName('rename-new');
    const category = await service.insertCategory(
      { name: oldName, description: null, icon: null, isActive: true },
      'faqs',
    );
    trackCategory(category.id);

    const [faqResult] = await db.insert(faqs).values({
      category: oldName,
      question: uniqQuestion('rename'),
      answer: 'A',
      isActive: true,
    });
    const faqId = Number(faqResult.insertId);
    trackFaq(faqId);

    expect(await service.countFaqsUsingCategory(oldName)).toBe(1);
    expect(await service.countFaqsUsingCategory(newName)).toBe(0);

    await service.renameFaqCategory(oldName, newName);
    expect(await service.countFaqsUsingCategory(oldName)).toBe(0);
    expect(await service.countFaqsUsingCategory(newName)).toBe(1);

    const rows = await db
      .select({ id: faqs.id })
      .from(faqs)
      .where(eq(faqs.category, newName));
    expect(rows.map((row) => Number(row.id))).toContain(faqId);

    const sameName = uniqName('no-op');
    const sameCategory = await service.insertCategory(
      { name: sameName, description: null, icon: null, isActive: true },
      'faqs',
    );
    trackCategory(sameCategory.id);
    const [sameFaqResult] = await db.insert(faqs).values({
      category: sameName,
      question: uniqQuestion('no-op'),
      answer: 'A',
      isActive: true,
    });
    trackFaq(Number(sameFaqResult.insertId));

    await service.renameFaqCategory(sameName, sameName);
    expect(await service.countFaqsUsingCategory(sameName)).toBe(1);
  });

  it('urutan list global name ASC; filter ID fixture sebelum membandingkan', async () => {
    const tags = ['ord-b', 'ord-a', 'ord-c'];
    const names = tags.map(uniqName);
    const ids: number[] = [];
    for (const name of names) {
      const created = await service.insertCategory({
        name,
        description: null,
        icon: null,
        isActive: true,
      });
      trackCategory(created.id);
      ids.push(created.id);
    }

    const rows = await service.findCategories(false, 'services');
    const ours = rows.filter((row) => ids.includes(row.id)).map((row) => row.name);
    expect(ours).toEqual([names[1], names[0], names[2]]);
  });
});
