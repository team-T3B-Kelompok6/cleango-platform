import { asc, eq, sql } from 'drizzle-orm';
import { database } from '../config/database.js';
import { faqs } from '../models/faqs.js';
import type { FaqRecord, FaqInput } from '../types/faq.js';

// Proyeksi persistence; tanpa pemetaan DTO publik.
const FAQ_COLUMNS = {
  id: faqs.id,
  category: faqs.category,
  viewCount: faqs.viewCount,
  question: faqs.question,
  answer: faqs.answer,
  published: faqs.isActive,
  updatedAt: faqs.updatedAt,
} as const;

export async function listFaqs(): Promise<FaqRecord[]> {
  const rows = await database
    .select(FAQ_COLUMNS)
    .from(faqs)
    .orderBy(asc(faqs.sortOrder), asc(faqs.id));
  return rows;
}

export async function listPublishedFaqs(): Promise<FaqRecord[]> {
  const rows = await database
    .select(FAQ_COLUMNS)
    .from(faqs)
    .where(eq(faqs.isActive, true))
    .orderBy(asc(faqs.sortOrder), asc(faqs.id));
  return rows;
}

export async function findFaq(id: number): Promise<FaqRecord | null> {
  const rows = await database
    .select(FAQ_COLUMNS)
    .from(faqs)
    .where(eq(faqs.id, id))
    .limit(1);
  return rows[0] ?? null;
}

export async function insertFaq(input: FaqInput): Promise<number> {
  const [result] = await database
    .insert(faqs)
    .values({
      category: input.category,
      question: input.question,
      answer: input.answer,
      isActive: input.published,
      // sortOrder memakai default model (0) seperti kontrak lama.
    });
  return Number(result.insertId);
}

export async function updateFaqById(
  id: number,
  input: Partial<FaqInput>,
): Promise<boolean> {
  // IF per field: field absent mempertahankan nilai lama; string kosong dan
  // false tetap tersimpan. Input kosong tetap UPDATE sah (FOUND_ROWS).
  const [result] = await database
    .update(faqs)
    .set({
      category: sql`IF(${input.category !== undefined}, ${input.category ?? ''}, ${faqs.category})`,
      question: sql`IF(${input.question !== undefined}, ${input.question ?? ''}, ${faqs.question})`,
      answer: sql`IF(${input.answer !== undefined}, ${input.answer ?? ''}, ${faqs.answer})`,
      isActive: sql`IF(${input.published !== undefined}, ${input.published ?? false}, ${faqs.isActive})`,
    })
    .where(eq(faqs.id, id));
  return result.affectedRows > 0;
}

export async function deleteFaqById(id: number): Promise<boolean> {
  const [result] = await database.delete(faqs).where(eq(faqs.id, id));
  return result.affectedRows > 0;
}

/** Counts one read so the app can rank the most popular questions. */
export async function incrementFaqView(id: number): Promise<boolean> {
  const [result] = await database
    .update(faqs)
    .set({ viewCount: sql`${faqs.viewCount} + 1` })
    .where(eq(faqs.id, id));
  return result.affectedRows > 0;
}

export async function findFaqViewCount(id: number): Promise<number | null> {
  const rows = await database
    .select({ viewCount: faqs.viewCount })
    .from(faqs)
    .where(eq(faqs.id, id))
    .limit(1);
  return rows[0] ? Number(rows[0].viewCount ?? 0) : null;
}
