// Categories are managed in the `service_categories` table (admin dashboard can
// add new ones), so the API accepts any name instead of a hardcoded whitelist.
export type ServiceCategory = string;

export interface PlatformServiceInput {
  name: string;
  category: ServiceCategory;
  duration: string;
  durationMinutes: number;
  price: number;
  description: string;
  imageUrl: string | null;
  active: boolean;
  features: string[];
}

export interface PlatformService {
  id: string;
  name: string;
  category: ServiceCategory;
  duration: string;
  price: number;
  description: string;
  imageUrl: string | null;
  active: boolean;
  features: string[];
}

export type ServiceSort = 'name' | 'price' | 'category' | 'newest';
export const SERVICE_SORTS: ServiceSort[] = ['name', 'price', 'category', 'newest'];

export interface PlatformServiceFilters {
  search?: string | null;
  category?: ServiceCategory | null;
  activeOnly?: boolean;
  sort?: ServiceSort;
}

// Rekaman tulis repository: kategori sudah menjadi ID, slug sudah dihitung service.
export interface PlatformServiceInsertRecord {
  categoryId: number;
  name: string;
  slug: string;
  description: string;
  price: number;
  durationMinutes: number;
  durationLabel: string;
  isActive: boolean;
  imageUrl: string | null;
  features: string[];
}

export interface PlatformServiceUpdateRecord {
  name?: string;
  categoryId?: number;
  durationLabel?: string;
  durationMinutes?: number;
  price?: number;
  description?: string;
  isActive?: boolean;
  imageUrl?: string | null;
  features?: string[];
}
