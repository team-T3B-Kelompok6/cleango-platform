import { and, eq, isNull, sql, type SQLWrapper } from 'drizzle-orm';
import { database } from '../config/database.js';
import { users } from '../models/users.js';
import type {
  InsertCustomerInput,
  SocialCustomerCreateInput,
  UpdateUserProfileInput,
  User,
} from '../types/auth.js';

// Proyeksi sama dengan USER_COLUMNS lama: nama kolom snake_case diubah ke
// camelCase, password_changed_at sengaja tidak termasuk.
const userColumns = {
  id: users.id,
  name: users.name,
  email: users.email,
  passwordHash: users.passwordHash,
  phone: users.phone,
  gender: users.gender,
  birthDate: users.birthDate,
  avatarUrl: users.avatarUrl,
  role: users.role,
  authProvider: users.authProvider,
  isActive: users.isActive,
  archivedAt: users.archivedAt,
  createdAt: users.createdAt,
  updatedAt: users.updatedAt,
} as const;

async function readBack(id: number, message: string): Promise<User> {
  const user = await findUserById(id);
  if (!user) throw new Error(message);
  return user;
}

export async function findUserByEmail(email: string): Promise<User | null> {
  const rows = await database
    .select(userColumns)
    .from(users)
    .where(and(eq(users.email, email), isNull(users.archivedAt)))
    .limit(1);
  return rows[0] ?? null;
}

export async function findUserByPhone(phone: string): Promise<User | null> {
  const rows = await database
    .select(userColumns)
    .from(users)
    .where(and(eq(users.phone, phone), isNull(users.archivedAt)))
    .limit(1);
  return rows[0] ?? null;
}

// Normalisasi di SQL mengikuti normalizePhone: buang non-digit, ubah awalan 62
// menjadi 0, dan pastikan awalan 0. REGEXP_REPLACE butuh MySQL 8.0+ atau
// MariaDB 10.0.5+; versi lebih lama tidak mendukung fungsi ini.
function normalizedPhoneExpression(value: string | SQLWrapper) {
  const digits = sql<string>`REGEXP_REPLACE(${value}, '[^0-9]', '')`;
  return sql<string>`CASE
    WHEN ${digits} LIKE '62%' THEN CONCAT('0', SUBSTRING(${digits}, 3))
    WHEN ${digits} LIKE '0%' THEN ${digits}
    ELSE CONCAT('0', ${digits})
  END`;
}

// Pencarian exact: format lama (08/62/+62, spasi, tanda baca) dinormalisasi di
// SQL sebelum dibandingkan, bukan dengan LIKE substring. Proyeksi hanya id dan
// phone agar passwordHash tidak ikut terbaca; indeks unik pada kolom phone
// tetap melindungi bentuk kanonik saat race.
export async function findUsersByNormalizedPhone(
  phone: string,
): Promise<Array<{ id: number; phone: string | null }>> {
  return database
    .select({ id: users.id, phone: users.phone })
    .from(users)
    .where(and(isNull(users.archivedAt), eq(normalizedPhoneExpression(users.phone), normalizedPhoneExpression(phone))));
}

export async function findUserById(id: number): Promise<User | null> {
  const rows = await database
    .select(userColumns)
    .from(users)
    .where(and(eq(users.id, id), isNull(users.archivedAt)))
    .limit(1);
  return rows[0] ?? null;
}

export async function insertCustomer(input: InsertCustomerInput): Promise<User> {
  const [result] = await database.insert(users).values({
    name: input.name,
    email: input.email,
    passwordHash: input.passwordHash,
    phone: input.phone,
    role: 'customer',
    authProvider: 'local',
  });
  return readBack(Number(result.insertId), 'User gagal dibaca setelah dibuat');
}

export async function insertSocialCustomer(
  input: SocialCustomerCreateInput,
): Promise<User> {
  const [result] = await database.insert(users).values({
    name: input.name,
    email: input.email,
    passwordHash: input.passwordHash,
    role: 'customer',
    authProvider: input.provider,
  });
  return readBack(Number(result.insertId), 'User gagal dibaca setelah dibuat');
}

export async function updateUserProfile(
  id: number,
  input: UpdateUserProfileInput,
): Promise<User> {
  // IF per field: field absent mempertahankan nilai lama; string kosong tetap
  // tersimpan. Selalu menghasilkan UPDATE yang sah.
  const [result] = await database
    .update(users)
    .set({
      name: sql`IF(${input.name !== undefined}, ${input.name ?? ''}, ${users.name})`,
      email: sql`IF(${input.email !== undefined}, ${input.email ?? ''}, ${users.email})`,
      phone: sql`IF(${input.phone !== undefined}, ${input.phone ?? ''}, ${users.phone})`,
      gender: sql`IF(${input.gender !== undefined}, ${input.gender ?? null}, ${users.gender})`,
      birthDate: sql`IF(${input.birthDate !== undefined}, ${input.birthDate ?? null}, ${users.birthDate})`,
      avatarUrl: sql`IF(${input.avatarUrl !== undefined}, ${input.avatarUrl ?? ''}, ${users.avatarUrl})`,
    })
    .where(and(eq(users.id, id), isNull(users.archivedAt)));
  if (result.affectedRows === 0) throw new Error('User tidak ditemukan');
  return readBack(id, 'User gagal dibaca setelah diperbarui');
}

export async function updateUserPassword(
  id: number,
  passwordHash: string,
): Promise<void> {
  // NOW() dari database, bukan jam aplikasi.
  await database
    .update(users)
    .set({ passwordHash, passwordChangedAt: sql`NOW()` })
    .where(and(eq(users.id, id), isNull(users.archivedAt)));
}

/**
 * Perbandingan issuedAt vs password_changed_at di dalam MySQL agar zona waktu
 * konsisten; parsing DATETIME di JavaScript menghasilkan offset salah.
 */
export async function isTokenRevoked(
  id: number,
  issuedAtSeconds: number,
): Promise<boolean> {
  const rows = await database
    .select({
      revoked: sql<boolean>`${users.archivedAt} IS NOT NULL OR (${users.passwordChangedAt} IS NOT NULL
        AND ${issuedAtSeconds} < UNIX_TIMESTAMP(${users.passwordChangedAt}))`,
    })
    .from(users)
    .where(eq(users.id, id))
    .limit(1);
  return Boolean(rows[0]?.revoked);
}
