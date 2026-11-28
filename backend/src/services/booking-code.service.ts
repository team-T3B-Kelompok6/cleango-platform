import { randomUUID } from 'node:crypto';
import { updateBookingCode } from '../repositories/booking-code.repository.js';
import type { LeasedDatabase } from '../types/connection-lease.js';

export const BOOKING_CODE_PREFIX = 'CG';
export const BOOKING_CODE_PLACEHOLDER_PREFIX = `${BOOKING_CODE_PREFIX}-TMP-`;

// Placeholder hanya hidup di dalam transaksi insert; dipakai menunggu insertId
// dan tidak boleh bocor ke notifikasi, pembayaran, atau respons pelanggan.
export function transactionalBookingCode(): string {
  return `${BOOKING_CODE_PLACEHOLDER_PREFIX}${randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

// Nomor persisten diturunkan dari insertId: urut naik dan melompat saat
// transaksi gagal, tanpa memakai kembali nomor batal.
export function persistentBookingCode(insertId: number): string {
  return `${BOOKING_CODE_PREFIX}-${String(insertId).padStart(6, '0')}`;
}

export async function finalizeBookingCode(db: LeasedDatabase, id: number): Promise<string> {
  const code = persistentBookingCode(id);
  await updateBookingCode(db, id, code);
  return code;
}
