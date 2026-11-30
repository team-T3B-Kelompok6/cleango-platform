import type { database } from '../config/database.js';

export type DiscountType = 'percentage' | 'fixed';
export type PromoScope = 'all' | 'services';

export interface Promo {
  id: string;
  name: string;
  code: string;
  discountType: DiscountType;
  discountValue: number;
  maxDiscount: number | null;
  minPurchase: number;
  scope: PromoScope;
  serviceIds: string[];
  startsOn: string;
  endsOn: string;
  usageLimit: number | null;
  perCustomerLimit: number;
  stackable: boolean;
  active: boolean;
  bannerUrl?: string | null;
  usedCount?: number;
  // Kuota aktif dari fakta booking; dipakai validasi admin agar penahanan
  // sementara (QRIS pending, tunai belum ditugaskan) tidak oversubscribe.
  activeUsageCount?: number;
}

export interface PromoInput {
  name: string;
  code: string;
  discountType: DiscountType;
  discountValue: number;
  maxDiscount: number | null;
  minPurchase: number;
  scope: PromoScope;
  serviceIds: string[];
  startsOn: string;
  endsOn: string;
  usageLimit: number | null;
  perCustomerLimit: number;
  stackable: boolean;
  active: boolean;
  bannerUrl?: string | null;
}

export interface PromoBanner {
  id: string;
  imageUrl: string;
}

// Baris tabel promos sesuai nilai driver; service yang mengubahnya ke DTO.
export interface PromoRecord {
  id: number;
  name: string;
  code: string;
  discountType: DiscountType;
  discountValue: string;
  maximumDiscount: string | null;
  minimumOrder: string;
  quota: number | null;
  usedCount: number;
  startsAt: Date;
  endsAt: Date;
  isActive: boolean;
  scope: PromoScope;
  serviceIds: string | null;
  perCustomerLimit: number;
  stackable: boolean;
  bannerUrl: string | null;
}

// Record boleh memuat fakta pemakaian aktual dari query, bukan hasil hitung ulang.
export interface PromoUsageFacts extends PromoRecord {
  nonCashPaidUsageCount?: number | null;
  cashAssignedUsageCount?: number | null;
}

// Nilai kolom yang sudah disiapkan service untuk INSERT/UPDATE.
export interface PromoWrite {
  code: string;
  name: string;
  discountType: DiscountType;
  discountValue: string;
  maximumDiscount: string | null;
  minimumOrder: string;
  quota: number | null;
  startsAt: Date;
  endsAt: Date;
  isActive: boolean;
  scope: PromoScope;
  serviceIds: string;
  perCustomerLimit: number;
  stackable: boolean;
  bannerUrl: string | null;
}

export type PromoPatch = Partial<PromoWrite>;

export type PromoExecutor = Pick<typeof database, 'select' | 'insert' | 'update' | 'delete'>;
