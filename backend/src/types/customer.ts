export interface Customer {
  id: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  joined: string;
  active: boolean;
  orderCount?: number;
  totalSpent?: number;
  area?: string | undefined;
}

export interface CustomerUpdateInput {
  name?: string;
  phone?: string;
  email?: string;
  active?: boolean;
  address?: string;
}

// Bentuk baris repository: phone/address masih nullable, id masih number,
// createdAt masih Date. Pemetaan ke DTO publik dilakukan service.
export interface CustomerRecord {
  id: number;
  name: string;
  email: string;
  phone: string | null;
  isActive: boolean;
  createdAt: Date;
  address: string | null;
  city: string | null;
  orderCount: number;
  totalSpent: number;
}
