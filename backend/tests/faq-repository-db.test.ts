import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'mysql2/promise';
import { inArray } from 'drizzle-orm';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

type Repo = typeof import('../src/services/faq.service.js');
type Persistence = typeof import('../src/repositories/faq.repository.js');
type DatabaseModule = typeof import('../src/config/database.js');
type FaqsModel = typeof import('../src/models/faqs.js');
type ErrorMiddleware = typeof import('../src/middleware/error.middleware.js');
type FaqInput = import('../src/types/faq.js').FaqInput;

const FAQ_KEYS = [
  'answer',
  'category',
  'id',
  'published',
  'question',
  'updatedAt',
  'viewCount',
];

const stamp = Date.now();
const suite = describe.skipIf(process.env.RUN_DB_TESTS !== '1');

function uniqQuestion(tag: string): string {
  return `qa-faq-${tag}-${stamp}-${Math.random().toString(36).slice(2, 8)}`;
}

suite('faq repository QA (RUN_DB_TESTS=1)', () => {
  let pool: Pool;
  let repo: Repo;
  let persistence: Persistence;
  let db: DatabaseModule['db'];
  let faqs: FaqsModel['faqs'];
  let globalErrorHandler: ErrorMiddleware['globalErrorHandler'];
  let closeDatabase: (() => Promise<void>) | null = null;
  let qaVerified = false;
  const createdIds: number[] = [];

  async function insertDirect(
    values: FaqsModel['faqs']['$inferInsert'],
  ): Promise<number> {
    const [result] = await db.insert(faqs).values(values);
    return Number(result.insertId);
  }

  function track(id: number): void {
    createdIds.push(id);
  }

  function errorApp(route: RequestHandler) {
    const app = express();
    app.use(express.json());
    app.post('/faq', route);
    app.use(globalErrorHandler);
    return app;
  }

  function throwApp(error: unknown) {
    const route: RequestHandler = (_request, _response, next) => {
      next(error);
    };
    return errorApp(route);
  }

  beforeAll(async () => {
    // Env QA divalidasi dulu; import runtime baru setelah lolos.
    readQaConfig();

    const poolModule = await import('../src/lib/db.js');
    const databaseModule = await import('../src/config/database.js');
    const faqsModule = await import('../src/models/faqs.js');
    const middlewareModule = await import('../src/middleware/error.middleware.js');

    pool = poolModule.pool;
    db = databaseModule.db;
    faqs = faqsModule.faqs;
    closeDatabase = databaseModule.closeDatabase;
    globalErrorHandler = middlewareModule.globalErrorHandler;

    // Satu koneksi yang sama membuktikan instance QA; DML baru sah setelah ini.
    await assertQaInstance(pool);
    qaVerified = true;

    repo = await import('../src/services/faq.service.js');
    persistence = await import('../src/repositories/faq.repository.js');
  });

  afterAll(async () => {
    try {
      if (qaVerified && db && createdIds.length > 0) {
        await db.delete(faqs).where(inArray(faqs.id, createdIds));
      }
    } finally {
      if (closeDatabase) await closeDatabase();
    }
  });

  it('insert lalu find: DTO tujuh kolom dengan tipe publik lama', async () => {
    const question = uniqQuestion('dto');
    const created = await repo.insertFaq({
      category: 'QA Kategori',
      question,
      answer: 'QA jawaban',
      published: true,
    });
    track(Number(created.id));

    expect(Object.keys(created).sort()).toEqual([...FAQ_KEYS].sort());
    expect(created.id).toBe(String(Number(created.id)));
    expect(typeof created.viewCount).toBe('number');
    expect(Number.isInteger(created.viewCount)).toBe(true);
    expect(typeof created.published).toBe('boolean');
    expect(new Date(created.updatedAt).toISOString()).toBe(created.updatedAt);

    const found = await repo.findFaq(Number(created.id));
    expect(found).toEqual(created);
    const record = await persistence.findFaq(Number(created.id));
    expect(record).toEqual({ ...created, id: Number(created.id), updatedAt: new Date(created.updatedAt) });
    expect(typeof record?.id).toBe('number');
    expect(record?.updatedAt).toBeInstanceOf(Date);
  });

  it('listPublished hanya memuat isActive true; listFaqs memuat semua', async () => {
    const activeQ = uniqQuestion('pub-on');
    const inactiveQ = uniqQuestion('pub-off');
    const active = await repo.insertFaq({
      category: 'QA Pub',
      question: activeQ,
      answer: 'A',
      published: true,
    });
    const inactive = await repo.insertFaq({
      category: 'QA Pub',
      question: inactiveQ,
      answer: 'A',
      published: false,
    });
    track(Number(active.id));
    track(Number(inactive.id));

    const all = await repo.listFaqs();
    const published = await repo.listPublishedFaqs();
    const allIds = all.map((row) => row.id);
    const publishedIds = published.map((row) => row.id);

    expect(allIds).toContain(active.id);
    expect(allIds).toContain(inactive.id);
    expect(publishedIds).toContain(active.id);
    expect(publishedIds).not.toContain(inactive.id);
  });

  it('urutan list sortOrder ASC lalu id ASC', async () => {
    const q1 = uniqQuestion('ord-1');
    const q2 = uniqQuestion('ord-2');
    const q3 = uniqQuestion('ord-3');
    const idSort2 = await insertDirect({
      category: 'QA Urut',
      question: q1,
      answer: 'A',
      sortOrder: 2,
      isActive: true,
    });
    const idSort0 = await insertDirect({
      category: 'QA Urut',
      question: q2,
      answer: 'A',
      sortOrder: 0,
      isActive: true,
    });
    const idSort1 = await insertDirect({
      category: 'QA Urut',
      question: q3,
      answer: 'A',
      sortOrder: 1,
      isActive: true,
    });
    track(idSort2);
    track(idSort0);
    track(idSort1);

    const rows = await repo.listFaqs();
    const ours = rows
      .filter((row) => [idSort2, idSort0, idSort1].includes(Number(row.id)))
      .map((row) => Number(row.id));
    expect(ours).toEqual([idSort0, idSort1, idSort2]);
  });

  it('update partial: absent dipertahankan, string kosong dan false tersimpan', async () => {
    const created = await repo.insertFaq({
      category: 'Kategori Asli',
      question: uniqQuestion('partial'),
      answer: 'Jawaban Asli',
      published: true,
    });
    const id = Number(created.id);
    track(id);

    const kosong = await repo.updateFaqById(id, {
      answer: '',
      published: false,
    });
    expect(kosong).not.toBeNull();
    expect(kosong?.question).toBe(created.question);
    expect(kosong?.category).toBe('Kategori Asli');
    expect(kosong?.answer).toBe('');
    expect(kosong?.published).toBe(false);

    const absent = await repo.updateFaqById(id, { question: '' });
    expect(absent?.answer).toBe('');
    expect(absent?.published).toBe(false);
    expect(absent?.category).toBe('Kategori Asli');
    expect(absent?.question).toBe('');

    const row = await repo.findFaq(id);
    expect(row?.question).toBe('');
    expect(row?.answer).toBe('');
    expect(row?.published).toBe(false);
  });

  it('update input kosong tetap UPDATE sah dan nilai lama utuh', async () => {
    const question = uniqQuestion('empty-update');
    const created = await repo.insertFaq({
      category: 'Kategori Tetap',
      question,
      answer: 'Jawaban Tetap',
      published: true,
    });
    const id = Number(created.id);
    track(id);

    const updated = await repo.updateFaqById(id, {});
    expect(updated).not.toBeNull();
    expect(updated?.id).toBe(created.id);
    expect(updated?.category).toBe('Kategori Tetap');
    expect(updated?.question).toBe(question);
    expect(updated?.answer).toBe('Jawaban Tetap');
    expect(updated?.published).toBe(true);
    expect(updated?.viewCount).toBe(0);
  });

  it('not found: find null, update null, delete false, view null', async () => {
    const missing = 999_999_999;
    expect(await repo.findFaq(missing)).toBeNull();
    expect(await repo.updateFaqById(missing, { answer: 'x' })).toBeNull();
    expect(await repo.deleteFaqById(missing)).toBe(false);
    expect(await repo.incrementFaqView(missing)).toBeNull();
    expect(await persistence.findFaq(missing)).toBeNull();
    expect(await persistence.updateFaqById(missing, {})).toBe(false);
    expect(await persistence.incrementFaqView(missing)).toBe(false);
    expect(await persistence.findFaqViewCount(missing)).toBeNull();
  });

  it('repository melaporkan fakta persistence tanpa DTO atau readback operasi', async () => {
    const id = await persistence.insertFaq({ category: 'QA Record', question: uniqQuestion('record'), answer: 'A', published: true });
    track(id);
    expect(typeof id).toBe('number');
    const before = await persistence.findFaq(id);
    expect(before?.id).toBe(id);
    expect(before?.updatedAt).toBeInstanceOf(Date);
    expect(await persistence.updateFaqById(id, {})).toBe(true);
    expect(await persistence.findFaq(id)).toEqual(before);
    expect(await persistence.incrementFaqView(id)).toBe(true);
    expect(await persistence.findFaqViewCount(id)).toBe(1);
    expect(await persistence.deleteFaqById(id)).toBe(true);
    expect(await persistence.deleteFaqById(id)).toBe(false);
  });

  it('null runtime tetap fallback lama; updatedAt berubah hanya saat nilai berubah', async () => {
    const oldTime = new Date('2020-01-01T00:00:00.000Z');
    const question = uniqQuestion('runtime-null');
    const id = await insertDirect({ category: 'QA Null', question, answer: 'A', isActive: true, updatedAt: oldTime });
    track(id);
    expect((await repo.updateFaqById(id, {}))?.updatedAt).toBe(oldTime.toISOString());
    const input: Partial<FaqInput> = {};
    // Mensimulasikan caller JavaScript: null bukan kontrak input TypeScript.
    for (const field of ['category', 'answer', 'published']) {
      Reflect.set(input, field, null);
    }
    const updated = await repo.updateFaqById(id, input);
    expect(updated?.category).toBe('');
    expect(updated?.question).toBe(question);
    expect(updated?.answer).toBe('');
    expect(updated?.published).toBe(false);
    expect(new Date(updated?.updatedAt ?? 0).getTime()).toBeGreaterThan(oldTime.getTime());
  });

  it('incrementFaqView atomik lalu readback', async () => {
    const created = await repo.insertFaq({
      category: 'QA View',
      question: uniqQuestion('view'),
      answer: 'A',
      published: true,
    });
    const id = Number(created.id);
    track(id);

    expect(await repo.incrementFaqView(id)).toBe(1);
    expect(await repo.incrementFaqView(id)).toBe(2);
    const row = await repo.findFaq(id);
    expect(row?.viewCount).toBe(2);
  });

  it('category null legacy tetap null, bukan string kosong', async () => {
    const id = await insertDirect({
      category: null,
      question: uniqQuestion('null-category'),
      answer: 'A',
      isActive: true,
    });
    track(id);

    const found = await repo.findFaq(id);
    expect(found?.category).toBeNull();
    const listed = (await repo.listFaqs()).find((row) => row.id === String(id));
    expect(listed?.category).toBeNull();
  });

  it('delete menghapus baris sendiri lalu idempotent false', async () => {
    const created = await repo.insertFaq({
      category: 'QA Hapus',
      question: uniqQuestion('delete'),
      answer: 'A',
      published: true,
    });
    const id = Number(created.id);
    track(id);

    expect(await repo.deleteFaqById(id)).toBe(true);
    expect(await repo.findFaq(id)).toBeNull();
    expect(await repo.deleteFaqById(id)).toBe(false);
  });

  it('duplicate key lewat globalErrorHandler: 400 body persis, SQL tidak bocor', async () => {
    const question = uniqQuestion('dup');
    const payload: FaqInput = {
      category: 'QA Dup',
      question,
      answer: 'A',
      published: true,
    };
    const first = await repo.insertFaq(payload);
    track(Number(first.id));

    const route: RequestHandler = async (req, res, next) => {
      try {
        const data = await repo.insertFaq(req.body as FaqInput);
        res.status(201).json({ data });
      } catch (error) {
        next(error);
      }
    };
    const response = await request(errorApp(route)).post('/faq').send(payload);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      message: 'Data dengan nilai tersebut sudah tersedia',
    });
    expect(response.text).not.toContain('INSERT');
    expect(response.text).not.toContain(question);
  });

  it('cause ER_NO_REFERENCED_ROW_2 dikenali di bawah wrapper: 400 body persis', async () => {
    const cause = Object.assign(new Error('driver detail'), {
      code: 'ER_NO_REFERENCED_ROW_2',
    });
    const wrapped = Object.assign(new Error('internal'), { cause });
    const response = await request(throwApp(wrapped)).post('/faq').send({});

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ message: 'Data referensi tidak ditemukan' });
    expect(response.text).not.toContain('driver detail');
  });

  it('kode ER_ROW_IS_REFERENCED_2 top-level tetap 409 body lama', async () => {
    const error = Object.assign(new Error('internal'), {
      code: 'ER_ROW_IS_REFERENCED_2',
    });
    const response = await request(throwApp(error)).post('/faq').send({});

    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      message: 'Data masih digunakan dan tidak dapat dihapus',
    });
  });

  it('cause siklus dan kode generik: 500 body generik, internal tidak bocor', async () => {
    const cyclic: { name: string; code: string; cause?: unknown } = {
      name: 'RangeError',
      code: 'CYCLIC_CODE',
    };
    cyclic.cause = cyclic;

    const response = await request(throwApp(cyclic)).post('/faq').send({});
    expect(response.status).toBe(500);
    expect(response.body).toEqual({ message: 'Terjadi kesalahan pada server' });
    expect(response.text).not.toContain('CYCLIC_CODE');

    const generic = Object.assign(new Error('boom secret'), {
      code: 'ER_SOMETHING_ELSE',
    });
    const second = await request(throwApp(generic)).post('/faq').send({});
    expect(second.status).toBe(500);
    expect(second.body).toEqual({ message: 'Terjadi kesalahan pada server' });
    expect(second.text).not.toContain('boom secret');
  });
});
