import mysql from 'mysql2/promise';
import { drizzle } from 'drizzle-orm/mysql2';

export interface DrizzleClientConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
}

function validasiConfig(config: unknown): asserts config is DrizzleClientConfig {
  if (typeof config !== 'object' || config === null) {
    throw new TypeError('konfigurasi klien harus berupa objek');
  }

  const { host, port, user, password, database } = config as DrizzleClientConfig;

  if (typeof host !== 'string' || host.trim() === '') {
    throw new TypeError('host wajib berupa string nonkosong');
  }
  if (typeof user !== 'string' || user.trim() === '') {
    throw new TypeError('user wajib berupa string nonkosong');
  }
  if (typeof database !== 'string' || database.trim() === '') {
    throw new TypeError('database wajib berupa string nonkosong');
  }
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new TypeError('port wajib berupa bilangan bulat antara 1 dan 65535');
  }
  if (typeof password !== 'string') {
    throw new TypeError('password wajib berupa string');
  }
}

export function createDrizzleClient(config: DrizzleClientConfig) {
  validasiConfig(config);

  const pool = mysql.createPool({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    database: config.database,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    decimalNumbers: true,
    timezone: 'Z',
  });

  const db = drizzle(pool);

  return {
    db,
    close: () => pool.end(),
  };
}
