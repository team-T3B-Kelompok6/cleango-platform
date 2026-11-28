import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inArray } from 'drizzle-orm';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

type Repo = typeof import('../src/repositories/banner.repository.js');
type DatabaseModule = typeof import('../src/config/database.js');
type BannersModel = typeof import('../src/models/banners.js');

const suite = describe.skipIf(process.env.RUN_DB_TESTS !== '1');

const stamp = Date.now();

// URL sintetis.example.invalid; bukan data pengguna nyata.
function uniqImage(tag: string): string {
  return `https://example.invalid/qa-banner-${tag}-${stamp}-${Math.random()
    .toString(36)
    .slice(2, 8)}.png`;
}

suite('banner repository QA (RUN_DB_TESTS=1)', () => {
  let repo: Repo;
  let db: DatabaseModule['db'];
  let banners: BannersModel['banners'];
  let closeDatabase: (() => Promise<void>) | null = null;
  let qaVerified = false;
  const createdIds: number[] = [];

  function track(id: number): void {
    createdIds.push(id);
  }

  async function insertDirect(imageUrl: string, createdAt: Date): Promise<number> {
    const [result] = await db.insert(banners).values({ imageUrl, createdAt });
    return Number(result.insertId);
  }

  beforeAll(async () => {
    // Env QA divalidasi dulu; import runtime baru setelah lolos.
    readQaConfig();

    const databaseModule = await import('../src/config/database.js');
    const bannersModule = await import('../src/models/banners.js');

    db = databaseModule.db;
    banners = bannersModule.banners;
    closeDatabase = databaseModule.closeDatabase;

    // Instance QA dibuktikan sebelum DML; data uji hanya milik suite ini.
    await assertQaInstance(db.$client);
    qaVerified = true;

    repo = await import('../src/repositories/banner.repository.js');
  });

  afterAll(async () => {
    try {
      if (qaVerified && db && createdIds.length > 0) {
        await db.delete(banners).where(inArray(banners.id, createdIds));
      }
    } finally {
      if (closeDatabase) await closeDatabase();
    }
  });

  it('insert lalu find: proyeksi dua kolom dan id publik string', async () => {
    const imageUrl = uniqImage('dto');
    const id = await repo.insertBanner(imageUrl);
    track(id);

    expect(typeof id).toBe('number');
    const created = await repo.findBanner(id);
    expect(created).not.toBeNull();
    expect(Object.keys(created as object).sort()).toEqual(['id', 'imageUrl']);
    expect(created?.id).toBe(String(id));
    expect(created?.imageUrl).toBe(imageUrl);

    const listed = await repo.listBanners();
    const row = listed.find((item) => item.id === String(id));
    expect(row).toEqual(created);
    expect(Object.keys(row as object).sort()).toEqual(['id', 'imageUrl']);
  });

  it('update URL sama tetap berhasil (FOUND_ROWS)', async () => {
    const imageUrl = uniqImage('same-url');
    const id = await repo.insertBanner(imageUrl);
    track(id);

    expect(await repo.updateBannerById(id, imageUrl)).toBe(true);
    expect((await repo.findBanner(id))?.imageUrl).toBe(imageUrl);
  });

  it('URL kosong tetap tersimpan', async () => {
    const id = await repo.insertBanner(uniqImage('empty-url'));
    track(id);

    expect(await repo.updateBannerById(id, '')).toBe(true);
    expect((await repo.findBanner(id))?.imageUrl).toBe('');
  });

  it('list urut createdAt ASC dari fixture eksplisit', async () => {
    const base = Date.parse('2026-01-01T00:00:00Z');
    const oldest = await insertDirect(uniqImage('ord-1'), new Date(base));
    const middle = await insertDirect(uniqImage('ord-2'), new Date(base + 60_000));
    const newest = await insertDirect(uniqImage('ord-3'), new Date(base + 120_000));
    track(oldest);
    track(middle);
    track(newest);

    const rows = await repo.listBanners();
    const ours = rows
      .filter((row) => [oldest, middle, newest].includes(Number(row.id)))
      .map((row) => Number(row.id));
    expect(ours).toEqual([oldest, middle, newest]);
  });

  it('not found: find null, update false, delete false', async () => {
    const missing = 999_999_999;
    expect(await repo.findBanner(missing)).toBeNull();
    expect(await repo.updateBannerById(missing, uniqImage('missing'))).toBe(false);
    expect(await repo.deleteBannerById(missing)).toBe(false);
  });

  it('delete menghapus baris sendiri lalu idempotent false', async () => {
    const id = await repo.insertBanner(uniqImage('delete'));
    track(id);

    expect(await repo.deleteBannerById(id)).toBe(true);
    expect(await repo.findBanner(id)).toBeNull();
    expect(await repo.deleteBannerById(id)).toBe(false);
  });
});
