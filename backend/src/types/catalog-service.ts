// DTO dan rekam tulis katalog layanan warisan.
// Service mempertahankan bentuk lama: isActive angka 0/1, price number,
// createdAt/updatedAt Date. ORM model boleh memakai boolean/string.

export interface Service {
  id: number;
  categoryId: number;
  categoryName: string;
  categoryIconUrl: string | null;
  name: string;
  description: string | null;
  price: number;
  durationMinutes: number;
  imageUrl: string | null;
  isActive: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface ServiceInclusion {
  id: number;
  description: string;
  sortOrder: number;
}

export interface ServiceInput {
  categoryId: number;
  name: string;
  description: string | null;
  price: number;
  durationMinutes: number;
  imageUrl: string | null;
  isActive: boolean;
}

export interface ServiceFilters {
  search: string | null;
  categoryId: number | null;
  activeOnly: boolean;
}

export interface ServiceReviewStats {
  rating: number | null;
  reviewCount: number;
  satisfactionPercentage: number;
}

export interface PublicServiceReview {
  id: string;
  name: string;
  avatarUrl: string | null;
  rating: number;
  comment: string;
  createdAt: string;
  photos: string[];
}

export interface ServiceSummary {
  serviceId: number;
  rating: number | null;
  reviewCount: number;
  orderCount: number;
}

// Rekaman tulis repository: slug sudah dihitung service.
export interface CatalogServiceInsertRecord {
  categoryId: number;
  name: string;
  slug: string;
  description: string | null;
  price: number;
  durationMinutes: number;
  imageUrl: string | null;
  isActive: boolean;
}

export interface CatalogServiceUpdateRecord {
  categoryId?: number;
  name?: string;
  description?: string | null;
  price?: number;
  durationMinutes?: number;
  imageUrl?: string | null;
  isActive?: boolean;
}
