import { AppError } from '../lib/AppError.js';
import { isPhoneNumber, normalizePhone } from '../lib/contact.js';
import {
  findUserById,
  findUsersByNormalizedPhone,
  insertCustomer,
  updateUserProfile as persistUserProfile,
} from '../repositories/user.repository.js';
import type {
  InsertCustomerInput,
  UpdateUserProfileInput,
  User,
} from '../types/auth.js';

const PHONE_TAKEN_MESSAGE = 'Nomor telepon sudah terdaftar';
const EMAIL_TAKEN_MESSAGE = 'Email sudah terdaftar';

type DuplicateCarrier = {
  code?: unknown;
  errno?: unknown;
  message?: unknown;
  sqlMessage?: unknown;
};

// Drizzle membungkus error mysql2 (DrizzleQueryError) di `cause`. Telusuri
// rantai cause dengan batas dan pelacakan siklus; SQL dan parameter pada error
// luar tidak pernah dibaca.
const MAX_CAUSE_DEPTH = 5;

function duplicateCarrier(error: unknown): (DuplicateCarrier & { cause?: unknown }) | null {
  const visited = new Set<object>();
  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth += 1) {
    if (current === null || typeof current !== 'object') return null;
    if (visited.has(current)) return null;
    visited.add(current);
    const carrier = current as DuplicateCarrier & { cause?: unknown };
    if (carrier.code === 'ER_DUP_ENTRY' || Number(carrier.errno) === 1062) return carrier;
    current = carrier.cause;
  }
  return null;
}

// Hanya error duplikat MySQL yang dipetakan; error DB lain dilepas apa adanya.
function duplicateField(carrier: DuplicateCarrier): 'phone' | 'email' | 'other' {
  const message = `${String(carrier.sqlMessage ?? '')} ${String(carrier.message ?? '')}`;
  // Nama constraint dibaca dari pesan, bukan dari nilai yang diduplikasi:
  // nilai email bisa memuat kata "phone" dan sebaliknya.
  const key = /for key '([^']+)'/i.exec(message)?.[1]?.split('.').pop()?.toLowerCase() ?? '';
  if (key === 'uq_users_phone') return 'phone';
  if (key === 'uq_users_email') return 'email';
  return 'other';
}

function mapDatabaseError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const carrier = duplicateCarrier(error);
  if (!carrier) throw error;
  const field = duplicateField(carrier);
  if (field === 'phone') return new AppError(409, PHONE_TAKEN_MESSAGE, 'PHONE_TAKEN');
  if (field === 'email') return new AppError(409, EMAIL_TAKEN_MESSAGE, 'EMAIL_TAKEN');
  return new AppError(409, 'Data dengan nilai tersebut sudah tersedia');
}

export async function preparePhone(input: string, exceptUserId?: number): Promise<string> {
  const phone = normalizePhone(input);
  if (!isPhoneNumber(phone)) throw new AppError(400, 'Nomor telepon tidak valid');
  const matches = await findUsersByNormalizedPhone(phone);
  const conflict = matches.some((user) => user.id !== exceptUserId);
  if (conflict) throw new AppError(409, PHONE_TAKEN_MESSAGE, 'PHONE_TAKEN');
  return phone;
}

export async function createCustomer(input: InsertCustomerInput): Promise<User> {
  try {
    return await insertCustomer(input);
  } catch (error) {
    throw mapDatabaseError(error);
  }
}

export async function updateContactProfile(
  id: number,
  input: UpdateUserProfileInput,
): Promise<User> {
  try {
    return await persistUserProfile(id, input);
  } catch (error) {
    throw mapDatabaseError(error);
  }
}

export async function assertBookingPhone(userId: number): Promise<void> {
  const user = await findUserById(userId);
  if (!user || user.role !== 'customer') throw new AppError(404, 'Customer tidak ditemukan');
  const phone = user.phone ? normalizePhone(user.phone) : '';
  if (!isPhoneNumber(phone)) {
    throw new AppError(400, 'Nomor telepon wajib diisi sebelum memesan', 'PHONE_REQUIRED', {
      phone: 'Nomor telepon wajib diisi pada profil sebelum memesan.',
    });
  }
  // Nomor legacy milik akun lain tetap bentrok dan ditolak; tidak ada merge.
  await preparePhone(phone, userId);
}
