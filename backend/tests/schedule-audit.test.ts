import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as scheduleModel from '../src/modules/schedule/schedule.model.js';
import {
  createSchedule,
  deleteSchedule,
  updateSchedule,
} from '../src/modules/schedule/schedule.controller.js';
import {
  deleteScheduleById,
  insertSchedule,
  updateScheduleById,
} from '../src/modules/schedule/schedule.model.js';

// Transport sintetis: SQL dibentuk Drizzle mysql2 sungguhan, audit dan transaksi dapat diamati.
const harness = vi.hoisted(() => {
  type CleanerRow = { id: number; name: string };
  type ShiftRow = {
    id: number;
    cleanerId: number;
    date: string;
    start: string;
    end: string;
    status: string;
    isDaily: boolean;
  };
  type Statement = { sql: string; params: unknown[] };
  type AuditEntry = {
    adminId: number;
    action: string;
    entityType: string;
    entityId: number;
    before: Record<string, unknown> | null;
    after: Record<string, unknown> | null;
  };

  const statements: Statement[] = [];
  const state = {
    statements,
    begins: 0,
    commits: 0,
    rollbacks: 0,
    nextId: 1,
    failNextAudit: false,
    cleaners: [] as CleanerRow[],
    shifts: [] as ShiftRow[],
    audits: [] as AuditEntry[],
  };

  function parseJson(value: unknown): Record<string, unknown> | null {
    if (typeof value !== 'string') return null;
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : null;
    } catch {
      return null;
    }
  }

  function shiftRow(shift: ShiftRow): unknown[] {
    return [shift.cleanerId, shift.date, shift.start, shift.end, shift.status, shift.isDaily];
  }

  function scheduleRow(shift: ShiftRow): unknown[] {
    const cleaner = state.cleaners.find((item) => item.id === shift.cleanerId);
    return [
      shift.id,
      shift.cleanerId,
      cleaner?.name ?? '',
      shift.date,
      shift.start,
      shift.end,
      shift.status,
      shift.isDaily,
    ];
  }

  function respond(sql: string, params: unknown[]): [unknown, unknown] {
    statements.push({ sql, params });
    const text = sql.replace(/`/g, '').toLowerCase();

    if (text.startsWith('begin')) {
      state.begins += 1;
      return [{}, undefined];
    }
    if (text.startsWith('commit')) {
      state.commits += 1;
      return [{}, undefined];
    }
    if (text.startsWith('rollback')) {
      state.rollbacks += 1;
      return [{}, undefined];
    }

    if (text.includes('from cleaners')) {
      if (text.includes('name = ?')) {
        const row = state.cleaners.find((item) => item.name === String(params[0]));
        return [row ? [[row.id]] : [], undefined];
      }
      const id = Number(params[0]);
      const row = state.cleaners.find((item) => item.id === id);
      return [row ? [row.id] : [], undefined];
    }

    if (text.includes('from staff_shifts')) {
      if (text.includes('inner join cleaners')) {
        const id = Number(params[0]);
        const shift = state.shifts.find((item) => item.id === id);
        return [shift ? [scheduleRow(shift)] : [], undefined];
      }
      if (text.includes('cleaner_id = ?') && text.includes('schedule_date = ?')) {
        const cleanerId = Number(params[0]);
        const targetDate = String(params[1]);
        const newEnd = String(params[2]);
        const newStart = String(params[3]);
        const excludeId = text.includes("id <> ?") ? Number(params[5]) : undefined;
        const found = state.shifts.find((shift) =>
          shift.cleanerId === cleanerId &&
          shift.date === targetDate &&
          shift.status !== 'Nonaktif' &&
          (excludeId === undefined || shift.id !== excludeId) &&
          shift.start < newEnd &&
          shift.end > newStart,
        );
        return [found ? [[found.id]] : [], undefined];
      }
      const id = Number(params[0]);
      const shift = state.shifts.find((item) => item.id === id);
        return [shift ? [shiftRow(shift)] : [], undefined];
    }

    if (text.startsWith('insert into staff_shifts')) {
      const id = state.nextId++;
      state.shifts.push({
        id,
        cleanerId: Number(params[0]),
        date: String(params[1]),
        start: String(params[2]),
        end: String(params[3]),
        isDaily: Boolean(params[4]),
        status: String(params[5]),
      });
      return [{ insertId: id, affectedRows: 1 }, undefined];
    }

    if (text.startsWith('insert into admin_audit_logs')) {
      if (state.failNextAudit) {
        state.failNextAudit = false;
        throw new Error('Aksi audit tidak dikenal');
      }
      state.audits.push({
        adminId: Number(params[0]),
        action: String(params[1]),
        entityType: String(params[2]),
        entityId: Number(params[3]),
        before: parseJson(params[4]),
        after: parseJson(params[5]),
      });
      return [{ insertId: state.audits.length, affectedRows: 1 }, undefined];
    }

    if (text.startsWith('update staff_shifts')) {
      const id = Number(params[params.length - 1]);
      const shift = state.shifts.find((item) => item.id === id);
      if (shift) {
        const setPart = text.match(/set (.*) where/)?.[1] ?? '';
        let index = 0;
        for (const field of setPart.split(',').map((part) => part.trim())) {
          if (field === 'schedule_date = ?') shift.date = String(params[index++]);
          else if (field === 'start_time = ?') shift.start = String(params[index++]);
          else if (field === 'end_time = ?') shift.end = String(params[index++]);
          else if (field === 'status = ?') shift.status = String(params[index++]);
          else if (field === 'is_daily = ?') shift.isDaily = Boolean(params[index++]);
          else if (field === 'cleaner_id = ?') shift.cleanerId = Number(params[index++]);
          else index++;
        }
      }
      return [{ affectedRows: shift ? 1 : 0 }, undefined];
    }

    if (text.startsWith('delete from staff_shifts')) {
      const id = Number(params[0]);
      const index = state.shifts.findIndex((item) => item.id === id);
      if (index >= 0) state.shifts.splice(index, 1);
      return [{ affectedRows: index >= 0 ? 1 : 0 }, undefined];
    }

    return [{}, undefined];
  }

  function sqlOf(query: { sql: string } | string): string {
    return typeof query === 'string' ? query : query.sql;
  }

  const connection = {
    async query(query: { sql: string } | string, params: unknown[] = []) {
      return respond(sqlOf(query), params);
    },
    async execute(sql: string, params: unknown[] = []) {
      return respond(sql, params);
    },
    release() {},
    end() {},
  };

  const pool = {
    async getConnection() {
      return connection;
    },
    async query(query: { sql: string } | string, params: unknown[] = []) {
      return respond(sqlOf(query), params);
    },
    async execute(sql: string, params: unknown[] = []) {
      return respond(sql, params);
    },
    end() {},
  };

  return { state, pool };
});

vi.mock('../src/config/database.js', async () => {
  const { drizzle } = await import('drizzle-orm/mysql2');
  const database = drizzle(harness.pool as never);
  return { database, db: database, closeDatabase: async () => undefined };
});

const staffName = 'Petugas Uji';
const date = '2099-01-15';

beforeEach(() => {
  harness.state.statements.length = 0;
  harness.state.begins = 0;
  harness.state.commits = 0;
  harness.state.rollbacks = 0;
  harness.state.nextId = 1;
  harness.state.failNextAudit = false;
  harness.state.cleaners = [{ id: 1, name: staffName }];
  harness.state.shifts = [];
  harness.state.audits = [];
});

function auditEntry(): Record<string, unknown> | null {
  const calls = harness.state.audits;
  if (calls.length === 0) return null;
  const entry = calls[calls.length - 1];
  if (!entry) return null;
  return { ...entry, before: entry.before ?? null, after: entry.after ?? null };
}

describe('model schedule audit', () => {
  it('create mencatat audit dalam transaksi yang sama dengan actor nyata', async () => {
    const data = await insertSchedule(
      { date, staff: staffName, status: 'Terjadwal', time: '08.00–10.00 WIB' },
      7,
    );
    expect(data.id).toBe('1');
    expect(harness.state.begins).toBe(1);
    expect(harness.state.commits).toBe(1);
    expect(harness.state.rollbacks).toBe(0);

    const sqls = harness.state.statements.map((statement) =>
      statement.sql.replace(/`/g, '').toLowerCase(),
    );
    const beginAt = sqls.findIndex((sql) => sql.startsWith('begin'));
    const auditAt = sqls.findIndex((sql) => sql.includes('insert into admin_audit_logs'));
    const commitAt = sqls.findIndex((sql) => sql.startsWith('commit'));
    expect(beginAt).toBeGreaterThanOrEqual(0);
    expect(auditAt).toBeGreaterThan(beginAt);
    expect(commitAt).toBeGreaterThan(auditAt);

    expect(harness.state.audits).toHaveLength(1);
    const entry = auditEntry()!;
    expect(entry).toMatchObject({
      adminId: 7,
      action: 'create',
      entityType: 'schedules',
      entityId: 1,
      before: null,
    });
    expect(entry.after).toMatchObject({
      date,
      time: '08.00–10.00 WIB',
      staff: staffName,
      status: 'Terjadwal',
      summary: 'Buat jadwal baru',
    });
  });

  it('update mencatat before dan after dari database dengan actor', async () => {
    const created = await insertSchedule(
      { date, staff: staffName, status: 'Terjadwal', time: '08.00–10.00 WIB' },
      7,
    );
    harness.state.audits = [];
    const updated = await updateScheduleById(Number(created.id), { status: 'Selesai' }, 7);
    expect(updated?.status).toBe('Selesai');
    expect(harness.state.commits).toBeGreaterThan(0);
    expect(harness.state.audits).toHaveLength(1);
    const entry = auditEntry()!;
    expect(entry).toMatchObject({
      adminId: 7,
      action: 'update',
      entityType: 'schedules',
      entityId: Number(created.id),
    });
    expect(entry.before).toMatchObject({ status: 'Terjadwal' });
    expect(entry.after).toMatchObject({ status: 'Selesai' });
    expect(String((entry.after as Record<string, unknown>).summary)).toContain('jadwal');
  });

  it('update tanpa perubahan tidak mencatat audit palsu', async () => {
    const created = await insertSchedule(
      { date, staff: staffName, status: 'Terjadwal', time: '08.00–10.00 WIB' },
      7,
    );
    harness.state.audits = [];
    await updateScheduleById(
      Number(created.id),
      { date, staff: staffName, status: 'Terjadwal', time: '08.00–10.00 WIB' },
      7,
    );
    expect(harness.state.audits).toHaveLength(0);
    expect(harness.state.commits).toBeGreaterThan(0);
  });

  it('gagal audit memaksa rollback dan tidak commit', async () => {
    harness.state.failNextAudit = true;
    await expect(
      insertSchedule({ date, staff: staffName, status: 'Terjadwal', time: '08.00–10.00 WIB' }, 7),
    ).rejects.toMatchObject({ cause: { message: 'Aksi audit tidak dikenal' } });
    expect(harness.state.rollbacks).toBe(1);
    expect(harness.state.commits).toBe(0);
  });

  it('konflik shift tidak mencatat audit', async () => {
    await insertSchedule(
      { date, staff: staffName, status: 'Terjadwal', time: '08.00–10.00 WIB' },
      7,
    );
    harness.state.audits = [];
    await expect(
      insertSchedule({ date, staff: staffName, status: 'Terjadwal', time: '09.00–11.00 WIB' }, 7),
    ).rejects.toThrow('SHIFT_CONFLICT');
    expect(harness.state.audits).toHaveLength(0);
    expect(harness.state.rollbacks).toBeGreaterThan(0);
  });

  it('delete membaca before, menghapus, dan mencatat audit dalam transaksi', async () => {
    const created = await insertSchedule(
      { date, staff: staffName, status: 'Terjadwal', time: '08.00–10.00 WIB' },
      7,
    );
    harness.state.audits = [];
    // Isolasi hitungan transaksi dari fixture insert: data shifts/cleaners tetap.
    harness.state.statements.length = 0;
    harness.state.begins = 0;
    harness.state.commits = 0;
    harness.state.rollbacks = 0;
    const ok = await deleteScheduleById(Number(created.id), 7);
    expect(ok).toBe(true);
    expect(harness.state.begins).toBe(1);
    expect(harness.state.commits).toBe(1);
    expect(harness.state.rollbacks).toBe(0);
    expect(harness.state.audits).toHaveLength(1);

    const sqls = harness.state.statements.map((statement) =>
      statement.sql.replace(/`/g, '').toLowerCase(),
    );
    const beginAt = sqls.findIndex((sql) => sql.startsWith('begin'));
    const auditAt = sqls.findIndex((sql) => sql.includes('insert into admin_audit_logs'));
    const commitAt = sqls.findIndex((sql) => sql.startsWith('commit'));
    expect(beginAt).toBeGreaterThanOrEqual(0);
    expect(auditAt).toBeGreaterThan(beginAt);
    expect(commitAt).toBeGreaterThan(auditAt);

    const entry = auditEntry()!;
    expect(entry).toMatchObject({
      adminId: 7,
      action: 'delete',
      entityType: 'schedules',
      entityId: Number(created.id),
    });
    expect(entry.before).toEqual({
      date,
      time: '08.00–10.00 WIB',
      staff: staffName,
      status: 'Terjadwal',
    });
    expect(entry.after).toEqual({ summary: 'Hapus jadwal' });
    const lockSql = harness.state.statements
      .map((statement) => statement.sql)
      .filter((statement) => statement.toLowerCase().includes('for update'));
    const cleanerLock = lockSql.find((statement) => statement.includes('cleaners'));
    const shiftLock = lockSql.find((statement) => statement.includes('staff_shifts'));
    expect(cleanerLock).toBeTruthy();
    expect(shiftLock).toBeTruthy();
    expect(lockSql.indexOf(cleanerLock!)).toBeLessThan(lockSql.indexOf(shiftLock!));
  });

  it('jadwal tidak ditemukan tidak mencatat audit', async () => {
    const ok = await deleteScheduleById(999, 7);
    expect(ok).toBe(false);
    expect(harness.state.audits).toHaveLength(0);
    expect(harness.state.rollbacks).toBe(1);
    expect(harness.state.commits).toBe(0);
  });
});

describe('controller schedule', () => {
  const response = (): any => {
    const instance = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    instance.status.mockReturnThis();
    return instance;
  };

  it('createSchedule meneruskan actor dari request.user.id, bukan body', async () => {
    const request = {
      body: { date, time: '08.00–10.00 WIB', staff: staffName, status: 'Terjadwal', adminId: 999 },
      user: { id: 11 },
    } as any;
    const res = response();
    const next = vi.fn();
    await createSchedule(request, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(201);
    expect(harness.state.audits).toHaveLength(1);
    expect((auditEntry() as Record<string, unknown>).adminId).toBe(11);
  });

  it('updateSchedule meneruskan actor dari request.user.id', async () => {
    const created = await insertSchedule(
      { date, staff: staffName, status: 'Terjadwal', time: '08.00–10.00 WIB' },
      11,
    );
    harness.state.audits = [];
    const request = {
      params: { id: created.id },
      body: { status: 'Selesai', adminId: 999 },
      user: { id: 12 },
    } as any;
    const res = response();
    const next = vi.fn();
    await updateSchedule(request, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
    const entry = auditEntry() as Record<string, unknown>;
    expect(entry.adminId).toBe(12);
    expect(entry.action).toBe('update');
  });

  it('deleteSchedule meneruskan actor dari request.user.id', async () => {
    const created = await insertSchedule(
      { date, staff: staffName, status: 'Terjadwal', time: '08.00–10.00 WIB' },
      11,
    );
    harness.state.audits = [];
    const request = {
      params: { id: created.id },
      body: {},
      user: { id: 13 },
    } as any;
    const res = response();
    const next = vi.fn();
    await deleteSchedule(request, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
    const entry = auditEntry() as Record<string, unknown>;
    expect(entry.adminId).toBe(13);
    expect(entry.action).toBe('delete');
  });

  it('jadwal tidak ditemukan: 404 dan tidak ada audit', async () => {
    const request = { params: { id: '999' }, body: {}, user: { id: 11 } } as any;
    const res = response();
    const next = vi.fn();
    await deleteSchedule(request, res, next);
    expect(next).toHaveBeenCalledTimes(1);
    const error = next.mock.calls[0][0] as { statusCode?: number };
    expect(error.statusCode).toBe(404);
    expect(harness.state.audits).toHaveLength(0);
  });
});
