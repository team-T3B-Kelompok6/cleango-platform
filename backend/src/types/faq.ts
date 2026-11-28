// FAQ categories are managed in the admin dashboard (service_categories
// with resource='faqs'), so this is plain text, not a fixed union.
export type FaqCategory = string;

export interface FaqInput {
  category: FaqCategory;
  question: string;
  answer: string;
  published: boolean;
}

// category nullable di database: baris lama tetap null, bukan string kosong.
export interface Faq {
  id: string;
  category: FaqCategory | null;
  viewCount: number;
  question: string;
  answer: string;
  published: boolean;
  updatedAt: string;
}

// Record persistence internal; konversi publik dimiliki service.
export interface FaqRecord {
  id: number;
  category: FaqCategory | null;
  viewCount: number;
  question: string;
  answer: string;
  published: boolean;
  updatedAt: Date;
}
