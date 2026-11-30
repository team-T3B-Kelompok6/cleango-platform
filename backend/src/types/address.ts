export const MAX_ADDRESSES_PER_CUSTOMER = 5;

export interface Address {
  id: number;
  userId: number;
  label: string;
  recipientName: string;
  recipientPhone: string;
  streetAddress: string;
  city: string;
  province: string;
  postalCode: string | null;
  landmark: string | null;
  latitude: number | null;
  longitude: number | null;
  isPrimary: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface AddressInput {
  label: string;
  recipientName: string;
  recipientPhone: string;
  streetAddress: string;
  city: string;
  province: string;
  postalCode: string | null;
  landmark: string | null;
  latitude: number | null;
  longitude: number | null;
  isPrimary: boolean;
}
