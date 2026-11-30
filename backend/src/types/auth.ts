export type UserRole = 'customer' | 'admin';

export type AuthProvider = 'local' | 'google' | 'facebook';

// Hasil user publik internal: field lama, tanpa RowDataPacket dan tanpa
// passwordChangedAt.
export interface User {
  id: number;
  name: string;
  email: string;
  passwordHash: string;
  phone: string | null;
  gender?: 'Laki-laki' | 'Perempuan' | null;
  birthDate?: string | Date | null;
  avatarUrl: string | null;
  role: UserRole;
  authProvider: AuthProvider;
  isActive: boolean;
  archivedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface InsertCustomerInput {
  name: string;
  email: string;
  passwordHash: string;
  phone: string | null;
}

export interface UpdateUserProfileInput {
  name?: string;
  email?: string;
  phone?: string;
  gender?: 'Laki-laki' | 'Perempuan' | null;
  birthDate?: string | null;
  avatarUrl?: string;
}

export interface SocialCustomerInput {
  provider: AuthProvider;
  email: string;
  name: string;
}

export interface SocialCustomerCreateInput extends SocialCustomerInput {
  passwordHash: string;
}
