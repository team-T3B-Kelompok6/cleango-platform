import { getEnv } from './env.js';
import { createDrizzleClient } from '../db/client.js';

const env = getEnv();

const client = createDrizzleClient({
  host: env.DB_HOST,
  port: env.DB_PORT,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
});

export const database = client.db;
export const db = database;
export const closeDatabase = (): Promise<void> => client.close();
