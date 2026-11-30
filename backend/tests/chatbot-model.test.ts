import { beforeEach, describe, expect, it, vi } from 'vitest';

// Transport sintetis: SQL dan bind dibentuk Drizzle mysql2 sungguhan, bukan
// string statis. Baris SELECT kosong karena tes ini hanya menguji batas SQL.
const harness = vi.hoisted(() => {
  const statements: Array<{ sql: string; params: unknown[] }> = [];
  const collect = (sql: string, params: unknown[]) => {
    statements.push({ sql, params: [...params] });
    return [[], []];
  };
  // Drizzle mysql2 mengirim ({ sql, rowsAsArray }, params) ke client.query.
  const pool = {
    query: async (
      query: { sql: string; values?: unknown[] },
      params: unknown[] = [],
    ) => collect(query.sql, query.values ?? params),
    execute: async (sql: string, params: unknown[] = []) => collect(sql, params),
  };
  return { statements, pool };
});

vi.mock('../src/config/database.js', async () => {
  const { drizzle } = await import('drizzle-orm/mysql2');
  const database = drizzle(harness.pool as never);
  return { database, db: database, closeDatabase: async () => undefined };
});

import { countChatOrders, findChatOrder, listChatOrders, listChatPromos } from '../src/modules/chatbot/chatbot.model.js';

// Quote dan case dinormalisasi agar bentuk Drizzle boleh berubah.
function normalize(sql: string): string {
  return sql.replace(/`/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

describe('chat read-only SQL boundaries', () => {
  beforeEach(() => {
    harness.statements.length = 0;
  });

  it('binds both customer ownership and explicit order reference in one query', async () => {
    await findChatOrder(7, 'CL-123');
    expect(harness.statements).toHaveLength(1);
    const statement = harness.statements[0]!;
    const sql = normalize(statement.sql);
    expect(sql).toContain('bookings.customer_id = ?');
    expect(sql).toContain('users.is_active = ?');
    expect(statement.params).toContain(7);
    expect(statement.params).toContain('CL-123');
    expect(
      statement.params.some((value) => value === true || value === 1),
    ).toBe(true);
    expect(sql).not.toMatch(
      /insert|update|delete|street_address|phone|gateway_reference/,
    );
  });

  it('only reads currently active, unexpired promos with quota', async () => {
    await listChatPromos();
    expect(harness.statements).toHaveLength(1);
    const sql = normalize(harness.statements[0]!.sql);
    expect(sql).toContain('promos.is_active = ?');
    expect(sql).toContain('promos.starts_at <= now()');
    expect(sql).toContain('promos.ends_at > now()');
    expect(sql).toContain('promos.quota is null');
    expect(sql).toContain('promos.used_count < promos.quota');
    expect(sql).not.toMatch(/insert|update|delete/);
  });

  it('scopes counts and filtered pages to the same owner and payment-aware status rule', async () => {
    await countChatOrders(41);
    await listChatOrders(41, 6, 5, undefined, 'ongoing');
    const [counts, page] = harness.statements;
    for (const statement of [counts!, page!]) {
      const sql = normalize(statement.sql);
      expect(sql).toContain('bookings.customer_id = ?');
      expect(sql).toContain('users.is_active = ?');
      expect(sql).toContain("coalesce(payments.method, '') <> 'cash'");
      expect(statement.params).toContain(41);
    }
    expect(page!.params).toEqual(expect.arrayContaining(['ongoing', 6, 5]));
  });
});
