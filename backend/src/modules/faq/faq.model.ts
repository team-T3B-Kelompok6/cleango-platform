// Shim kompatibilitas: logika dimiliki services/faq.service.ts.
// Tidak ada SQL, driver, atau aturan bisnis di sini.
import type { Faq, FaqCategory, FaqInput } from '../../types/faq.js';

export type { Faq, FaqCategory, FaqInput };

async function service(): Promise<typeof import('../../services/faq.service.js')> {
  return import('../../services/faq.service.js');
}

export async function listFaqs(): Promise<Faq[]> {
  return (await service()).listFaqs();
}

export async function listPublishedFaqs(): Promise<Faq[]> {
  return (await service()).listPublishedFaqs();
}

export async function findFaq(id: number): Promise<Faq | null> {
  return (await service()).findFaq(id);
}

export async function insertFaq(input: FaqInput): Promise<Faq> {
  return (await service()).insertFaq(input);
}

export async function updateFaqById(
  id: number,
  input: Partial<FaqInput>,
): Promise<Faq | null> {
  return (await service()).updateFaqById(id, input);
}

export async function deleteFaqById(id: number): Promise<boolean> {
  return (await service()).deleteFaqById(id);
}

/** Counts one read so the app can rank the most popular questions. */
export async function incrementFaqView(id: number): Promise<number | null> {
  return (await service()).incrementFaqView(id);
}
