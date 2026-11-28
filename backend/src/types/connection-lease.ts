import type { PoolConnection } from 'mysql2/promise';
import type { MySql2Database } from 'drizzle-orm/mysql2';

export type LeasedDatabase = MySql2Database<Record<string, never>>;

export type LeasedTransaction = Parameters<Parameters<LeasedDatabase['transaction']>[0]>[0];

export interface ConnectionSource {
  getConnection(): Promise<PoolConnection>;
}

export interface ConnectionLease {
  readonly db: LeasedDatabase;
  readonly connection: PoolConnection;
  release(): void;
  destroy(): void;
  dispose(): void;
}
