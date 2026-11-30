import { randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import type { SocialCustomerInput, User } from '../types/auth.js';
import { findUserByEmail, insertSocialCustomer } from '../repositories/user.repository.js';

export async function findOrCreateSocialCustomer(
  input: SocialCustomerInput,
): Promise<User> {
  // Email lama apa pun tetap dikembalikan; aturan akun tidak diubah.
  const existing = await findUserByEmail(input.email);
  if (existing) return existing;

  const passwordHash = await bcrypt.hash(randomUUID(), 10);
  return insertSocialCustomer({
    name: input.name,
    email: input.email,
    provider: input.provider,
    passwordHash,
  });
}
