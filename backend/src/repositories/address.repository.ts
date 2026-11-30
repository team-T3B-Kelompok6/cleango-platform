import { and, asc, count, desc, eq, isNull, ne, notInArray, sql } from 'drizzle-orm';
import type { database } from '../config/database.js';
import { bookings } from '../models/bookings.js';
import { addresses } from '../models/addresses.js';
import type { Address, AddressInput } from '../types/address.js';

// Hanya operasi query Drizzle; database dan TXe punya bentuk yang sama.
type AddressDb = typeof database;
export type AddressExecutor = Pick<AddressDb, 'select' | 'insert' | 'update' | 'delete'>;

// Proyeksi publik 15 kolom, semua query membaca bentuk ini.
const ADDRESS_COLUMNS = {
  id: addresses.id,
  userId: addresses.userId,
  label: addresses.label,
  recipientName: addresses.recipientName,
  recipientPhone: addresses.recipientPhone,
  streetAddress: addresses.streetAddress,
  city: addresses.city,
  province: addresses.province,
  postalCode: addresses.postalCode,
  landmark: addresses.landmark,
  latitude: addresses.latitude,
  longitude: addresses.longitude,
  isPrimary: addresses.isPrimary,
  createdAt: addresses.createdAt,
  updatedAt: addresses.updatedAt,
} as const;

type AddressRow = {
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
  latitude: string | null;
  longitude: string | null;
  isPrimary: boolean;
  createdAt: Date;
  updatedAt: Date;
};

function mapAddress(row: AddressRow): Address {
  return {
    ...row,
    // decimal model mode string dipetakan ke Number untuk hasil publik.
    latitude: row.latitude === null ? null : Number(row.latitude),
    longitude: row.longitude === null ? null : Number(row.longitude),
  };
}

// Number -> string memakai konversi JS biasa; server tetap membulatkan.
function toDecimal(value: number | null): string | null {
  return value === null ? null : String(value);
}

export function createAddressRepository(executor: AddressExecutor) {
  return {
    async listByUser(userId: number): Promise<Address[]> {
      const rows = await executor
        .select(ADDRESS_COLUMNS)
        .from(addresses)
        .where(and(eq(addresses.userId, userId), isNull(addresses.archivedAt)))
        .orderBy(desc(addresses.isPrimary), asc(addresses.createdAt), asc(addresses.id));
      return rows.map(mapAddress);
    },

    async findById(id: number, userId: number, lock = false): Promise<Address | null> {
      const query = executor.select(ADDRESS_COLUMNS).from(addresses)
        .where(and(eq(addresses.id, id), eq(addresses.userId, userId), isNull(addresses.archivedAt))).limit(1);
      const rows = await (lock ? query.for('update') : query);
      return rows[0] ? mapAddress(rows[0]) : null;
    },

    async countByUser(userId: number): Promise<number> {
      const rows = await executor
        .select({ total: count() })
        .from(addresses)
        .where(and(eq(addresses.userId, userId), isNull(addresses.archivedAt)));
      return rows[0]?.total ?? 0;
    },

    // Kunci baris alamat pengguna seperti COUNT ... FOR UPDATE lama.
    async countForUpdate(userId: number): Promise<number> {
      const rows = await executor
        .select({ total: count() })
        .from(addresses)
        .where(and(eq(addresses.userId, userId), isNull(addresses.archivedAt)))
        .for('update');
      return rows[0]?.total ?? 0;
    },

    async countPrimary(userId: number): Promise<number> {
      const rows = await executor
        .select({ total: count() })
        .from(addresses)
        .where(and(eq(addresses.userId, userId), isNull(addresses.archivedAt), eq(addresses.isPrimary, true)));
      return rows[0]?.total ?? 0;
    },

    async unsetPrimary(userId: number): Promise<void> {
      await executor
        .update(addresses)
        .set({ isPrimary: false })
        .where(and(eq(addresses.userId, userId), isNull(addresses.archivedAt)));
    },

    async unsetPrimaryExcept(userId: number, id: number): Promise<void> {
      await executor
        .update(addresses)
        .set({ isPrimary: false })
        .where(and(eq(addresses.userId, userId), isNull(addresses.archivedAt), ne(addresses.id, id)));
    },

    async insertAddress(userId: number, input: AddressInput): Promise<number> {
      const [result] = await executor.insert(addresses).values({
        userId,
        label: input.label,
        recipientName: input.recipientName,
        recipientPhone: input.recipientPhone,
        streetAddress: input.streetAddress,
        city: input.city,
        province: input.province,
        postalCode: input.postalCode,
        landmark: input.landmark,
        latitude: toDecimal(input.latitude),
        longitude: toDecimal(input.longitude),
        isPrimary: input.isPrimary,
      });
      return Number(result.insertId);
    },

    async updateAddressFields(
      id: number,
      userId: number,
      fields: AddressInput,
    ): Promise<void> {
      await executor
        .update(addresses)
        .set({
          label: fields.label,
          recipientName: fields.recipientName,
          recipientPhone: fields.recipientPhone,
          streetAddress: fields.streetAddress,
          city: fields.city,
          province: fields.province,
          postalCode: fields.postalCode,
          landmark: fields.landmark,
          latitude: toDecimal(fields.latitude),
          longitude: toDecimal(fields.longitude),
          isPrimary: fields.isPrimary,
        })
        .where(and(eq(addresses.id, id), eq(addresses.userId, userId), isNull(addresses.archivedAt)));
    },

    async hasActiveBookings(id: number): Promise<boolean> {
      const [row] = await executor.select({ id: bookings.id }).from(bookings)
        .where(and(eq(bookings.addressId, id), notInArray(bookings.status, ['completed', 'cancelled'])))
        .limit(1).for('update');
      return row !== undefined;
    },

    async archiveOwnedAddress(id: number, userId: number): Promise<boolean> {
      const [result] = await executor
        .update(addresses)
        .set({ archivedAt: sql`CURRENT_TIMESTAMP`, isPrimary: false })
        .where(and(eq(addresses.id, id), eq(addresses.userId, userId), isNull(addresses.archivedAt)));
      return (result?.affectedRows ?? 0) > 0;
    },

    async promoteOldest(userId: number): Promise<void> {
      await executor
        .update(addresses)
        .set({ isPrimary: true })
        .where(and(eq(addresses.userId, userId), isNull(addresses.archivedAt)))
        .orderBy(asc(addresses.id))
        .limit(1);
    },
  };
}
