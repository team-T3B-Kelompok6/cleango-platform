import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { listAudit, writeAudit } from '../src/modules/audit/audit.model.js';
import { auditRouter } from '../src/modules/audit/audit.routes.js';

// Transport sintetis: repository/service Drizzle mysql2 sungguhan di atas pool
// palsu yang mengembalikan baris dua dimensi (rowsAsArray) sesuai proyeksi.
// Urutan baris mengikuti proyeksi repository adminAudit:
// id, adminId, adminName, action, entityType, entityId, oldValues, newValues, createdAt.
function auditRow(overrides: Record<number, unknown> = {}): unknown[] {
  const row: unknown[] = [
    9,
    1,
    'Admin Operasional',
    'update',
    'schedules',
    3,
    JSON.stringify({ date: '2026-10-20', password: 'rahasia' }),
    JSON.stringify({ date: '2026-10-21', summary: 'Ubah jadwal' }),
    Date.parse('2026-10-21T02:30:00Z'),
  ];
  for (const [index, value] of Object.entries(overrides)) {
    row[Number(index)] = value;
  }
  return row;
}

function makeHarness(row: readonly unknown[]) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const state = {
    calls,
    insertId: 9,
    rows: [row] as unknown[][],
    countRows: [[1]] as unknown[][],
    distinctRows: [[1, 'Admin Operasional']] as unknown[][],
  };

  function respond(sql: string, params: unknown[]): [unknown, unknown] {
    calls.push({ sql, params });
    const text = sql.replace(/`/g, '').toLowerCase();
    if (text.startsWith('insert')) return [{ insertId: state.insertId }, undefined];
    if (text.includes('count(')) return [state.countRows, undefined];
    if (text.startsWith('select distinct')) return [state.distinctRows, undefined];
    if (text.startsWith('select')) return [state.rows, undefined];
    return [{}, undefined];
  }

  const pool = {
    query: async (query: { sql: string } | string, params: unknown[] = []) =>
      respond(typeof query === 'string' ? query : query.sql, params),
    execute: async (sql: string, params: unknown[] = []) =>
      respond(sql, params),
  };

  // Boundary pool buatan: cast `as never` di sini, bukan any/suppression baru.
  return { pool, calls, state };
}

function insertCall(calls: Array<{ sql: string; params: unknown[] }>) {
  return calls.find((call) => /^insert/i.test(call.sql.replace(/`/g, '')));
}

describe('admin audit', () => {
  it('menyimpan tanpa token dan tidak mengembalikan password historis', async () => {
    const { pool, calls } = makeHarness(auditRow());
    const id = await writeAudit(pool as never, {
      adminId: 1,
      action: 'update',
      entityType: 'schedules',
      entityId: 3,
      summary: 'Ubah jadwal',
      before: { date: '2026-10-20', token: 'rahasia' },
      after: { date: '2026-10-21' },
    });
    assert.equal(id, 9);

    const insert = insertCall(calls);
    assert.ok(insert);
    const oldValues = JSON.parse(String(insert.params[4])) as Record<string, unknown>;
    const newValues = JSON.parse(String(insert.params[5])) as Record<string, unknown>;
    assert.equal(oldValues.token, undefined);
    assert.equal(oldValues.password, undefined);
    assert.equal(oldValues.date, '2026-10-20');
    assert.equal(newValues.date, '2026-10-21');
    assert.equal(newValues.summary, 'Ubah jadwal');
    assert.equal(newValues._auditClock, 'timestamp');
    assert.doesNotMatch(insert.sql, /UTC_TIMESTAMP/);
    assert.equal(newValues.password, undefined);
    assert.equal(newValues.token, undefined);

    const page = await listAudit(pool as never, { from: '2026-10-20', to: '2026-10-20', page: 1 });
    assert.equal(page.meta.total, 1);
    assert.deepEqual(page.admins, [{ id: '1', name: 'Admin Operasional' }]);
    assert.equal(page.data[0]?.summary, 'Ubah jadwal');
    assert.equal(page.data[0]?.before?.password, undefined);
    assert.equal(page.data[0]?.createdAt, '2026-10-21T02:30:00.000Z');
    assert.equal(calls.at(-2)?.params[0], Date.parse('2026-10-19T17:00:00Z') / 1000);
    assert.equal(calls.at(-2)?.params[1], Date.parse('2026-10-20T17:00:00Z') / 1000);
    assert.match(calls.at(-2)?.sql ?? '', /order by CASE/i);
  });

  it('membuang secret bersarang saat GET', async () => {
    const { pool } = makeHarness(
      auditRow({
        6: JSON.stringify({
          date: '2026-10-20',
          password: 'rahasia',
          staff: { name: 'Ani', password: 'rahasia', shifts: [{ time: '08:00', secret: 'z' }] },
        }),
        7: JSON.stringify({ summary: 'Ubah jadwal', date: '2026-10-21' }),
      }),
    );
    const page = await listAudit(pool as never, { page: 1 });
    const before = page.data[0]?.before;
    const staff = before?.staff as { name?: string; password?: string; shifts?: Array<{ time?: string; secret?: string }> };
    assert.equal(before?.password, undefined);
    assert.equal(staff.name, 'Ani');
    assert.equal(staff.password, undefined);
    assert.equal(staff.shifts?.[0]?.secret, undefined);
    assert.equal(staff.shifts?.[0]?.time, '08:00');
  });

  it('GET mewajibkan autentikasi admin', () => {
    const stack = (auditRouter as unknown as {
      stack: Array<{ name: string; route?: { path: string; methods: { get?: boolean } } }>;
    }).stack;
    assert.equal(stack.some((layer) => layer.name === 'authenticate'), true);
    assert.equal(stack.some((layer) => layer.name === 'requireAdmin'), true);
    assert.equal(stack.some((layer) => layer.route?.path === '/' && layer.route.methods.get === true), true);
  });
});
