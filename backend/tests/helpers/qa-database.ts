import path from 'node:path';
import type { RowDataPacket } from 'mysql2';
import type { Connection, Pool } from 'mysql2/promise';

export const QA_PORT = 33307;
export const QA_DB = 'cleango';
export const QA_HOSTS = new Set(['127.0.0.1', 'localhost']);
export const QA_DATA_DIR_PREFIX = 'qa-mysql-data-';
// Jika CLEANGO_QA_WORKSPACE_ROOT diisi host, gunakan nilainya langsung (harus absolut).
// Tanpa env, perilaku lama dipertahankan: resolve(cwd, '../..').
export function getWorkspaceRoot(): string {
  const envRoot = process.env['CLEANGO_QA_WORKSPACE_ROOT'];
  if (envRoot !== undefined && envRoot !== '') {
    if (!path.isAbsolute(envRoot)) {
      throw new Error(`CLEANGO_QA_WORKSPACE_ROOT harus path absolut: ${envRoot}`);
    }
    return envRoot;
  }
  return path.resolve(process.cwd(), '../..');
}
export const WORKSPACE_ROOT = getWorkspaceRoot();

export interface QaDatabaseConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
}

// path MySQL Windows memakai backslash; samakan slash dan case sebelum dibandingkan
export function samakanPath(target: string): string {
  return path.resolve(target).replace(/\\/g, '/').toLowerCase();
}

// runner QA mengisi DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASSWORD; tidak ada fallback
export function readQaConfig(): QaDatabaseConfig {
  const host = process.env.DB_HOST ?? '';
  const port = Number(process.env.DB_PORT);
  const database = process.env.DB_NAME ?? '';
  const user = process.env.DB_USER ?? '';
  const password: string | undefined = process.env.DB_PASSWORD;

  if (!QA_HOSTS.has(host)) {
    throw new Error(`DB_HOST harus loopback: ${host}`);
  }
  if (!Number.isInteger(port) || port !== QA_PORT) {
    throw new Error(`DB_PORT harus ${QA_PORT}: ${process.env.DB_PORT}`);
  }
  if (database !== QA_DB) {
    throw new Error(`DB_NAME harus ${QA_DB}: ${database}`);
  }
  if (user === '') {
    throw new Error('DB_USER wajib diisi');
  }
  if (typeof password !== 'string') {
    throw new Error('DB_PASSWORD wajib berupa string (password kosong eksplisit boleh)');
  }

  return { host, port, user, password, database };
}

// Metadata instance saja; tanpa data SQL. Memastikan koneksi menuju harness QA.
export async function assertQaInstance(pool: Pool | Connection): Promise<void> {
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT @@port AS port, @@datadir AS datadir',
  );
  const info = rows[0];
  if (!info) {
    throw new Error('metadata instance kosong');
  }
  const port = Number(info.port);
  const datadir = samakanPath(String(info.datadir));
  if (port !== QA_PORT) {
    throw new Error(`port instance bukan ${QA_PORT}: ${port}`);
  }
  if (path.posix.dirname(datadir) !== samakanPath(getWorkspaceRoot())) {
    throw new Error(`datadir bukan child root workspace: ${datadir}`);
  }
  if (!path.posix.basename(datadir).startsWith(QA_DATA_DIR_PREFIX)) {
    throw new Error(`datadir bukan folder QA: ${datadir}`);
  }
}
