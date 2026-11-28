import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type CapturedQuery = { sql: string; params: unknown[]; method: string };

const captured = vi.hoisted(() => ({
  queries: [] as CapturedQuery[],
  rows: [['device-token']] as unknown[][],
}));

// Boundary Drizzle: service/repository asli berjalan di atas transport
// mysql-proxy sintetis yang merekam SQL + parameter tanpa koneksi nyata.
vi.mock('../src/config/database.js', async () => {
  const { drizzle } = await import('drizzle-orm/mysql-proxy');

  const database = drizzle(async (sqlText, params, method) => {
    captured.queries.push({ sql: sqlText, params, method });

    if (method === 'all') {
      return { rows: captured.rows.map((row) => [...row]) };
    }

    return { rows: [{ insertId: 0, affectedRows: 1 }] };
  });

  return { database, db: database, closeDatabase: async () => {} };
});

import {
  registerPushDevice,
  unregisterPushDevice,
  listPushDevices,
} from '../src/modules/notifications/customer-push-device.model.js';

function digestOf(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}

function expectBuffer32(value: unknown, digest: Buffer): void {
  expect(Buffer.isBuffer(value)).toBe(true);
  expect((value as Buffer).length).toBe(32);
  expect((value as Buffer).equals(digest)).toBe(true);
}

beforeEach(() => {
  captured.queries.length = 0;
  captured.rows = [['device-token']];
});

describe('customer push device model', () => {
  it('registers atomically with hash uniqueness and authenticated owner', async () => {
    const userId = 42;
    const token = 'device-token';
    const digest = digestOf(token);

    await registerPushDevice(userId, token);

    expect(captured.queries).toHaveLength(1);
    const { sql, params, method } = captured.queries[0];
    expect(method).toBe('execute');
    expect(sql).toMatch(/^\s*insert\b/i);
    expect(sql).toContain('on duplicate key update');
    expect(sql).toMatch(/`user_id`\s*=\s*\?/i);
    expect(sql).toMatch(/`token`\s*=\s*\?/i);
    expect(sql).toMatch(/`updated_at`\s*=\s*now\(\)/i);
    expectBuffer32(params[0], digest);
    expect(params.slice(1, 3)).toEqual([userId, token]);
    expect(params.slice(3)).toEqual([userId, token]);
  });

  it('unregister cannot delete another user token', async () => {
    const userId = 7;
    const token = 'device-token';
    const digest = digestOf(token);

    await unregisterPushDevice(userId, token);

    expect(captured.queries).toHaveLength(1);
    const { sql, params, method } = captured.queries[0];
    expect(method).toBe('execute');
    expect(sql).toMatch(/^\s*delete\b/i);
    expect(sql).toContain('`user_id` = ?');
    expect(sql).toContain('`token_hash` = ?');
    expect(params[0]).toBe(userId);
    expectBuffer32(params[1], digest);
  });

  it('lists devices only for recipient', async () => {
    const userId = 42;

    await expect(listPushDevices(userId)).resolves.toEqual(['device-token']);

    expect(captured.queries).toHaveLength(1);
    const { sql, params, method } = captured.queries[0];
    expect(method).toBe('all');
    expect(sql).toMatch(/^\s*select\b/i);
    expect(sql).toContain('from `customer_push_devices`');
    expect(sql).toContain('`user_id` = ?');
    expect(sql).toMatch(/\blimit\b/i);
    expect(params).toContain(userId);
    expect(params).toContain(10);
  });
});
