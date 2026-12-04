import { beforeEach, describe, expect, it, vi } from 'vitest';

// Transport sintetis: SQL dibentuk Drizzle mysql2 sungguhan di atas pool palsu.
// SELECT menghasilkan baris dua dimensi (rowsAsArray) sesuai urutan kolom select.
const harness = vi.hoisted(() => {
  const statements: Array<{ sql: string; params: unknown[] }> = [];
  const state = {
    statements,
    insertId: 7,
    affectedRows: 1,
    rows: [] as unknown[][],
  };

  function sqlOf(query: { sql: string } | string): string {
    return typeof query === 'string' ? query : query.sql;
  }

  function respond(sql: string, params: unknown[]): [unknown, unknown] {
    statements.push({ sql, params });
    if (/^insert/i.test(sql)) {
      return [{ insertId: state.insertId, affectedRows: 1 }, undefined];
    }
    if (/^(update|delete)/i.test(sql)) {
      return [{ affectedRows: state.affectedRows }, undefined];
    }
    if (/^select/i.test(sql)) return [state.rows, undefined];
    return [{}, undefined];
  }

  const connection = {
    query: async (query: { sql: string } | string, params: unknown[] = []) =>
      respond(sqlOf(query), params),
    execute: async (sql: string, params: unknown[] = []) =>
      respond(sql, params),
    release() {},
    end() {},
  };

  const pool = {
    getConnection: async () => connection,
    query: async (query: { sql: string } | string, params: unknown[] = []) =>
      respond(sqlOf(query), params),
    execute: async (sql: string, params: unknown[] = []) =>
      respond(sql, params),
    end() {},
  };

  return { state, pool };
});

vi.mock('../src/config/database.js', async () => {
  const { drizzle } = await import('drizzle-orm/mysql2');
  const database = drizzle(harness.pool as never);
  return { database, db: database, closeDatabase: async () => undefined };
});

vi.mock('../src/services/catalog-service.service.js', () => ({
  findServices: async () => ['AC Repair', 'Carpentry', 'Valid', 'Also Valid'].map((name) => ({ name })),
}));

import {
  findStaff,
  insertStaff,
  listStaff,
  updateStaffById,
  type StaffInput,
} from '../src/modules/staff/staff.model.js';

// Urutan baris mengikuti proyeksi repository staffSelect:
// id, name, phone, area, photoUrl, trainerId, trainerName, trainerSkills,
// skills, databaseStatus, active, completedBookings, hasUpcomingShift.
const STAFF_SELECT_ORDER = [
  'id',
  'name',
  'phone',
  'area',
  'photoUrl',
  'trainerId',
  'trainerName',
  'trainerSkills',
  'skills',
  'databaseStatus',
  'active',
  'completedBookings',
  'hasUpcomingShift',
] as const;

const DEFAULT_STAFF_ROW: readonly unknown[] = [
  1,
  'Sari',
  '08123',
  'Pasar Baru',
  null,
  null,
  null,
  null,
  null,
  'available',
  1,
  0,
  0,
];

function staffRow(overrides: Record<number, unknown> = {}): unknown[] {
  const row = [...DEFAULT_STAFF_ROW];
  for (const [index, value] of Object.entries(overrides)) {
    row[Number(index)] = value;
  }
  return row;
}

function statementsWith(prefix: RegExp) {
  return harness.state.statements.filter((statement) => prefix.test(statement.sql));
}

beforeEach(() => {
  harness.state.statements.length = 0;
  harness.state.insertId = 7;
  harness.state.affectedRows = 1;
  harness.state.rows = [];
});

describe('staff model: row mapping', () => {
  it('returns completed booking count, never legacy cleaner rating', async () => {
    harness.state.rows = [staffRow({ 11: '2' })];
    const found = await findStaff(1);
    expect(found).toHaveProperty('completedBookings', 2);
    expect(found).not.toHaveProperty('rating');

    const select = statementsWith(/^select/i)[0];
    expect(select).toBeDefined();
    expect(select?.sql).toMatch(/count\s*\(\s*distinct[^)]*`bookings`\.`id`/i);
    expect(select?.sql).toMatch(/`bookings`\.`status`\s*=\s*\?/i);
    expect(select?.params).toContain('completed');
    expect(select?.sql).not.toContain('average_rating');
  });

  it('maps a null skills column to an empty array (legacy rows)', async () => {
    harness.state.rows = [staffRow({ 8: null })];
    const found = await findStaff(1);
    expect(found?.skills).toEqual([]);
  });

  it('parses a stored JSON skills array', async () => {
    harness.state.rows = [
      staffRow({ 8: JSON.stringify(['AC Repair', 'Archived', 'Carpentry']) }),
    ];
    const found = await findStaff(1);
    expect(found?.skills).toEqual(['AC Repair', 'Carpentry']);
  });

  it('falls back to an empty array when skills JSON is malformed', async () => {
    harness.state.rows = [staffRow({ 8: '{not-json' })];
    const found = await findStaff(1);
    expect(found?.skills).toEqual([]);
  });

  it('falls back to an empty array when skills JSON is not an array', async () => {
    harness.state.rows = [staffRow({ 8: JSON.stringify('oops') })];
    const found = await findStaff(1);
    expect(found?.skills).toEqual([]);
  });

  it('filters non-string entries from a parsed skills array', async () => {
    harness.state.rows = [
      staffRow({ 8: JSON.stringify(['Valid', 7, null, 'Also Valid']) }),
    ];
    const found = await findStaff(1);
    expect(found?.skills).toEqual(['Valid', 'Also Valid']);
  });

  it('maps database status to the API StaffStatus enum', async () => {
    harness.state.rows = [staffRow({ 9: 'busy', 10: 1 })];
    const found = await findStaff(1);
    expect(found?.status).toBe('Bertugas');
  });

  it('maps inactive staff to Nonaktif regardless of database status', async () => {
    harness.state.rows = [staffRow({ 9: 'available', 10: 0 })];
    const found = await findStaff(1);
    expect(found?.status).toBe('Nonaktif');
  });

  it('maps offline + active as Masa Training', async () => {
    harness.state.rows = [staffRow({ 9: 'offline', 10: 1 })];
    const found = await findStaff(1);
    expect(found?.status).toBe('Masa Training');
  });

  it('coerces a null photoUrl to null on the staff object', async () => {
    harness.state.rows = [staffRow({ 4: null })];
    const found = await findStaff(1);
    expect(found?.photoUrl).toBeNull();
  });

  it('qualifies the id in findStaff to avoid an ambiguous join column', async () => {
    await findStaff(1);
    const select = statementsWith(/^select/i)[0];
    expect(select?.sql).toMatch(
      /where\s+`cleaners`\.`id`\s*=\s*\?\s+limit\s*\?/i,
    );
    expect(select?.params).toEqual(['completed', 1, 1]);
    expect(select?.sql).toMatch(/left join `cleaners` `trainers`/i);
  });

  it('normalises rows into Staff[] on listStaff', async () => {
    harness.state.rows = [
      staffRow({ 0: 2, 1: 'Budi', 12: 1 }),
      staffRow({ 0: 3, 1: 'Budi', 12: 0 }),
    ];
    const list = await listStaff();
    expect(list).toHaveLength(2);
    expect(list.map((s) => s.id)).toEqual(['2', '3']);
    expect(list.map((s) => s.hasUpcomingShift)).toEqual([true, false]);
    const sql = statementsWith(/^select/i)[0]?.sql;
    expect(sql).toContain('`staff_shifts`.`cleaner_id` = `cleaners`.`id`');
    expect(sql).toContain("`staff_shifts`.`status` <> 'Nonaktif'");
    expect(sql).toContain('`staff_shifts`.`is_daily` = TRUE');
    expect(sql).toContain('`staff_shifts`.`schedule_date` >= DATE(UTC_TIMESTAMP() + INTERVAL 7 HOUR)');
  });
});

describe('staff model: insertStaff parameter binding', () => {
  const base: StaffInput = {
    name: 'Sari',
    phone: '08123',
    area: 'Pasar Baru',
    status: 'Tersedia',
  };

  function insertStatement() {
    return statementsWith(/^insert/i)[0];
  }

  function readBackStatement() {
    const selects = statementsWith(/^select/i);
    return selects[selects.length - 1];
  }

  beforeEach(() => {
    harness.state.insertId = 42;
    harness.state.rows = [staffRow({ 0: 42 })];
  });

  it('serialises empty skills as [] json by default', async () => {
    await insertStaff(base);
    const insert = insertStatement();
    // Urutan bind mengikuti definisi kolom tabel: skills sebelum trainer_id.
    expect(insert?.params).toEqual([
      'Sari',
      '08123',
      'Pasar Baru',
      null,
      '[]',
      null,
      'available',
      true,
    ]);
    expect(insert?.sql).toContain('insert into `cleaners`');
    expect(insert?.sql).toContain('`is_active`');

    const readBack = readBackStatement();
    expect(readBack?.sql).toMatch(
      /where\s+`cleaners`\.`id`\s*=\s*\?\s+limit\s*\?/i,
    );
    expect(readBack?.params).toEqual(['completed', 42, 1]);
  });

  it('binds a provided photoUrl and skills array', async () => {
    await insertStaff({
      ...base,
      photoUrl: 'https://cdn.example/a.png',
      skills: ['AC Repair', 'Carpentry'],
      status: 'Bertugas',
    });
    expect(insertStatement()?.params).toEqual([
      'Sari',
      '08123',
      'Pasar Baru',
      'https://cdn.example/a.png',
      JSON.stringify(['AC Repair', 'Carpentry']),
      null,
      'busy',
      true,
    ]);
  });

  it('binds Nonaktif status as inactive flag false', async () => {
    await insertStaff({ ...base, status: 'Nonaktif' });
    expect(insertStatement()?.params).toEqual([
      'Sari',
      '08123',
      'Pasar Baru',
      null,
      '[]',
      null,
      'offline',
      false,
    ]);
  });

  it('binds Masa Training as offline + active', async () => {
    await insertStaff({ ...base, status: 'Masa Training' });
    expect(insertStatement()?.params).toEqual([
      'Sari',
      '08123',
      'Pasar Baru',
      null,
      '[]',
      null,
      'offline',
      true,
    ]);
  });

  it('throws when the freshly inserted row cannot be read back', async () => {
    harness.state.rows = [];
    await expect(insertStaff(base)).rejects.toThrow(
      'Petugas gagal dibaca setelah dibuat',
    );
  });
});

describe('staff model: updateStaffById parameter binding', () => {
  function updateStatement() {
    const updates = statementsWith(/^update/i);
    return updates[updates.length - 1];
  }

  function setClause(): string {
    const sql = updateStatement()?.sql ?? '';
    return (/set\s+(.*?)\s+where/i.exec(sql)?.[1] ?? '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  beforeEach(() => {
    harness.state.affectedRows = 1;
    harness.state.rows = [staffRow()];
  });

  // Nama kasus dipertahankan untuk retensi. Kontrak unchanged fields kini
  // diuji lewat dynamic SET Drizzle: hanya kolom yang diberikan masuk SET.
  it('omits unchanged columns via the IF(flag, value, column) pattern', async () => {
    await updateStaffById(7, { name: 'Budi' });
    expect(setClause()).toBe('`name` = ?');
    expect(updateStatement()?.params).toEqual(['Budi', 7]);

    const sql = updateStatement()?.sql ?? '';
    for (const column of [
      '`phone`',
      '`area`',
      '`photo_url`',
      '`trainer_id`',
      '`skills`',
      '`status`',
      '`is_active`',
    ]) {
      expect(sql).not.toContain(column);
    }
    expect(sql).toMatch(/where\s+`cleaners`\.`id`\s*=\s*\?/i);
  });

  it('updates photoUrl to null when explicitly patched to null', async () => {
    await updateStaffById(7, { photoUrl: null });
    expect(setClause()).toBe('`photo_url` = ?');
    expect(updateStatement()?.params).toEqual([null, 7]);
  });

  it('stringifies skills when patched, keeping other columns intact', async () => {
    await updateStaffById(7, { skills: ['A', 'B'] });
    expect(setClause()).toBe('`skills` = ?');
    expect(updateStatement()?.params).toEqual([JSON.stringify(['A', 'B']), 7]);

    const sql = updateStatement()?.sql ?? '';
    for (const column of ['`name`', '`phone`', '`area`', '`photo_url`']) {
      expect(sql).not.toContain(column);
    }
  });

  it('returns null when no row is affected', async () => {
    harness.state.affectedRows = 0;
    const result = await updateStaffById(7, { name: 'Budi' });
    expect(result).toBeNull();
    expect(statementsWith(/^select/i)).toHaveLength(0);
  });

  it('reads the row back after a successful update', async () => {
    harness.state.rows = [staffRow({ 0: 7 })];
    await updateStaffById(7, { name: 'Budi' });
    const readBack = statementsWith(/^select/i)[0];
    expect(readBack?.sql).toMatch(
      /where\s+`cleaners`\.`id`\s*=\s*\?\s+limit\s*\?/i,
    );
    expect(readBack?.params).toEqual(['completed', 7, 1]);
  });
});
