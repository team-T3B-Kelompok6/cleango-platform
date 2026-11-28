// Kontrak data read-only chatbot. Bentuk dan tipe mengikuti hasil legacy.

import type { database } from '../config/database.js';

export interface ChatPromo {
  code: string;
  name: string;
  description: string | null;
  discountType: 'percentage' | 'fixed';
  discountValue: number;
  maximumDiscount: number | null;
  minimumOrder: number;
  endsAt: string;
}

export interface ChatOrder {
  bookingCode: string;
  service: string;
  status: string;
  date: string;
  time: string;
  paymentStatus: string | null;
  paymentMethod: string | null;
}

// Hanya query baca; database dan TX punya bentuk select yang sama.
export type ChatbotKnowledgeExecutor = Pick<typeof database, 'select'>;

// Baris mentah hasil select promo sebelum dipetakan ke DTO.
export type PromoRow = {
  code: string;
  name: string;
  description: string | null;
  discountType: 'percentage' | 'fixed';
  discountValue: string;
  maximumDiscount: string | null;
  minimumOrder: string;
  endsAt: string;
};
