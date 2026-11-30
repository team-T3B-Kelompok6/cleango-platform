export type CategoryResource = 'services' | 'faqs';

// Data-only: tanpa RowDataPacket. isActive tetap NUMBER 0/1 seperti mysql2 lama.
export interface Category {
  id: number;
  name: string;
  resource: CategoryResource;
  description: string | null;
  icon: string | null;
  isActive: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CategoryInput {
  name: string;
  description: string | null;
  icon: string | null;
  isActive: boolean;
}

export type CategoryDeleteResult =
  | 'deleted'
  | 'not_found'
  | 'in_use_by_services'
  | 'in_use_by_orders';

export interface PopularServiceCategory {
  iconUrl: string | null;
  id: string;
  name: string;
  serviceCount: number;
  orderCount: number;
  firstServiceId: string | null;
}
