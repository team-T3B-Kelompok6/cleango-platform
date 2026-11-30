import { drizzle } from 'drizzle-orm/mysql2';
import type { Pool, PoolConnection } from 'mysql2/promise';
import type { LeasedDatabase } from '../types/connection-lease.js';

// Koneksi milik caller; helper ini hanya membungkusnya dengan Drizzle.
export function bindExistingDatabase(source: Pool | PoolConnection): LeasedDatabase {
  return drizzle(source);
}
