// Shim kompatibilitas: implementasi pindah ke repository/service, file ini
// hanya re-export tipe dan wrapper dynamic import agar import lama (termasuk
// unit mock) tidak menyalakan koneksi DB lebih awal.
import type {
  AuthProvider,
  InsertCustomerInput,
  SocialCustomerInput,
  UpdateUserProfileInput,
  User,
  UserRole,
} from '../../types/auth.js';

export type {
  AuthProvider,
  InsertCustomerInput,
  SocialCustomerInput,
  UpdateUserProfileInput,
  User,
  UserRole,
};

export async function findUserByEmail(email: string): Promise<User | null> {
  const { findUserByEmail: find } = await import('../../repositories/user.repository.js');
  return find(email);
}

export async function findUserByPhone(phone: string): Promise<User | null> {
  const { findUserByPhone: find } = await import('../../repositories/user.repository.js');
  return find(phone);
}

export async function findUserById(id: number): Promise<User | null> {
  const { findUserById: find } = await import('../../repositories/user.repository.js');
  return find(id);
}

export async function insertCustomer(input: InsertCustomerInput): Promise<User> {
  const { insertCustomer: insert } = await import('../../repositories/user.repository.js');
  return insert(input);
}

export async function updateUserProfile(
  id: number,
  input: UpdateUserProfileInput,
): Promise<User> {
  const { updateUserProfile: update } = await import('../../repositories/user.repository.js');
  return update(id, input);
}

export async function updateUserPassword(
  id: number,
  passwordHash: string,
): Promise<void> {
  const { updateUserPassword: update } = await import('../../repositories/user.repository.js');
  return update(id, passwordHash);
}

export async function isTokenRevoked(
  id: number,
  issuedAtSeconds: number,
): Promise<boolean> {
  const { isTokenRevoked: check } = await import('../../repositories/user.repository.js');
  return check(id, issuedAtSeconds);
}

export async function findOrCreateSocialCustomer(
  input: SocialCustomerInput,
): Promise<User> {
  const { findOrCreateSocialCustomer: findOrCreate } = await import(
    '../../services/social-customer.service.js'
  );
  return findOrCreate(input);
}
