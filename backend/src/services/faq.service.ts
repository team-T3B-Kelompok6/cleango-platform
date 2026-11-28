import { AppError } from '../lib/AppError.js';
import * as repository from '../repositories/faq.repository.js';
import { listFaqCategoryNames } from '../modules/catalog/category.model.js';
import type { Faq, FaqInput, FaqRecord } from '../types/faq.js';
import {
  booleanValue,
  requiredText,
  requireChanges,
  validationError,
} from '../utils/resource-validation.js';

function mapFaq(row: FaqRecord): Faq {
  return {
    id: String(row.id),
    category: row.category,
    viewCount: Number(row.viewCount ?? 0),
    question: row.question,
    answer: row.answer,
    published: Boolean(row.published),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listFaqs(): Promise<Faq[]> {
  return (await repository.listFaqs()).map(mapFaq);
}

export async function listPublishedFaqs(): Promise<Faq[]> {
  return (await repository.listPublishedFaqs()).map(mapFaq);
}

export async function findFaq(id: number): Promise<Faq | null> {
  const row = await repository.findFaq(id);
  return row ? mapFaq(row) : null;
}

// API persistence-compatible: tanpa lookup kategori/validasi HTTP baru.
export async function insertFaq(input: FaqInput): Promise<Faq> {
  const id = await repository.insertFaq(input);
  const faq = await findFaq(id);
  if (!faq) throw new Error('FAQ gagal dibaca setelah dibuat');
  return faq;
}

export async function updateFaqById(
  id: number,
  input: Partial<FaqInput>,
): Promise<Faq | null> {
  if (!(await repository.updateFaqById(id, input))) return null;
  return findFaq(id);
}

export async function deleteFaqById(id: number): Promise<boolean> {
  return repository.deleteFaqById(id);
}

export async function incrementFaqView(id: number): Promise<number | null> {
  if (!(await repository.incrementFaqView(id))) return null;
  // Readback hilang setelah UPDATE tetap 0 seperti kontrak lama.
  return (await repository.findFaqViewCount(id)) ?? 0;
}

function inputFrom(
  body: Record<string, unknown>,
  partial: boolean,
  faqCategories: string[],
): Partial<FaqInput> {
  let category: string | undefined;
  if (!partial || body.category !== undefined) {
    const value = typeof body.category === 'string' ? body.category.trim() : '';
    if (!value || !faqCategories.includes(value))
      validationError({
        category:
          faqCategories.length > 0
            ? `Kategori FAQ tidak valid. Pilih salah satu: ${faqCategories.join(', ')}.`
            : 'Belum ada kategori FAQ. Tambahkan kategori terlebih dahulu.',
      });
    category = value;
  }
  const input: Partial<FaqInput> = {};
  const question = requiredText(body, 'question', 'Pertanyaan', 255, partial);
  const answer = requiredText(body, 'answer', 'Jawaban', 3000, partial);
  const published = booleanValue(body, 'published', 'Status publikasi', partial);
  if (category !== undefined) input.category = category;
  if (question !== undefined) input.question = question;
  if (answer !== undefined) input.answer = answer;
  if (published !== undefined) input.published = published;
  if (partial) requireChanges(input);
  return input;
}

export async function getFaq(id: number): Promise<Faq> {
  const data = await findFaq(id);
  if (!data) throw new AppError(404, 'FAQ tidak ditemukan.');
  return data;
}

export async function createFaq(body: Record<string, unknown>): Promise<Faq> {
  const input = inputFrom(body, false, await listFaqCategoryNames());
  // inputFrom memvalidasi field wajib; narrowing tanpa cast penutup error.
  if (input.category === undefined || input.question === undefined ||
      input.answer === undefined || input.published === undefined) {
    throw new Error('Input FAQ tidak lengkap');
  }
  return insertFaq({ category: input.category, question: input.question,
    answer: input.answer, published: input.published });
}

export async function updateFaq(
  id: number,
  body: Record<string, unknown>,
): Promise<Faq> {
  const input = inputFrom(body, true,
    body.category === undefined ? [] : await listFaqCategoryNames());
  const data = await updateFaqById(id, input);
  if (!data) throw new AppError(404, 'FAQ tidak ditemukan.');
  return data;
}

export async function deleteFaq(id: number): Promise<void> {
  if (!(await deleteFaqById(id))) throw new AppError(404, 'FAQ tidak ditemukan.');
}

export async function recordFaqView(id: number): Promise<number> {
  const viewCount = await incrementFaqView(id);
  if (viewCount === null) throw new AppError(404, 'FAQ tidak ditemukan.');
  return viewCount;
}
