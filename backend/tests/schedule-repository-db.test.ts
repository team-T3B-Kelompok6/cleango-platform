import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'mysql2/promise';
import { and, eq, inArray } from 'drizzle-orm';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

const enabled = process.env.RUN_DB_TESTS === '1';
const suite = enabled ? describe : describe.skip;

type Repo = typeof import('../src/repositories/schedule.repository.js');
type ScheduleService = typeof import('../src/services/schedule.service.js');
type DbConfig = typeof import('../src/config/database.js');
type CleanersModel = typeof import('../src/models/cleaners.js');
type StaffShiftsModel = typeof import('../src/models/staff-shifts.js');
type AdminAuditLogsModel = typeof import('../src/models/admin-audit-logs.js');
type UsersModel = typeof import('../src/models/users.js');

const stamp = Date.now();
const cleanerAName = `QA Schedule A ${stamp}`;
const cleanerBName = `QA Schedule B ${stamp}`;

function parseJson(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  if (value && typeof value === 'object') return value as Record<string, unknown>;
  return null;
}

suite('schedule repository QA (RUN_DB_TESTS=1)', () => {
  let pool: Pool;
  let closeDatabase: (() => Promise<void>) | null = null;
  let db: DbConfig['db'];
  let repo: Repo;
  let scheduleService: ScheduleService;
  let cleaners: CleanersModel['cleaners'];
  let staffShifts: StaffShiftsModel['staffShifts'];
  let adminAuditLogs: AdminAuditLogsModel['adminAuditLogs'];
  let users: UsersModel['users'];

  const cleanerIds: number[] = [];
  const shiftIds: number[] = [];
  const userIds: number[] = [];

  async function insertCleaner(name: string): Promise<number> {
    const [result] = await db.insert(cleaners).values({
      name,
      status: 'available',
      phone: `08${String(stamp).slice(-11)}${cleanerIds.length}`,
    });
    const id = Number(result.insertId);
    cleanerIds.push(id);
    return id;
  }

  async function insertAdmin(name: string): Promise<number> {
    const [result] = await db.insert(users).values({
      name,
      email: `qa-schedule-${stamp}-${userIds.length}@example.test`,
      passwordHash: 'x',
    });
    const id = Number(result.insertId);
    userIds.push(id);
    return id;
  }

  async function insertShift(
    cleanerId: number,
    date: string,
    start: string,
    end: string,
    status: string,
  ): Promise<number> {
    const [result] = await db.insert(staffShifts).values({
      cleanerId,
      scheduleDate: new Date(`${date}T00:00:00.000Z`),
      startTime: start,
      endTime: end,
      status,
    });
    const id = Number(result.insertId);
    shiftIds.push(id);
    return id;
  }

  async function auditsFor(entityId: number) {
    return db
      .select()
      .from(adminAuditLogs)
      .where(eq(adminAuditLogs.entityId, entityId));
  }

  let shiftA = 0;
  let shiftB = 0;
  let shiftC = 0;

  beforeAll(async () => {
    readQaConfig();
    const poolModule = await import('../src/lib/db.js');
    const databaseModule = await import('../src/config/database.js');
    pool = poolModule.pool;
    db = databaseModule.db;
    closeDatabase = databaseModule.closeDatabase;
    await assertQaInstance(pool);

    repo = (await import('../src/repositories/schedule.repository.js')).createScheduleRepository(databaseModule.database);
    scheduleService = await import('../src/services/schedule.service.js');
    cleaners = (await import('../src/models/cleaners.js')).cleaners;
    staffShifts = (await import('../src/models/staff-shifts.js')).staffShifts;
    adminAuditLogs = (await import('../src/models/admin-audit-logs.js')).adminAuditLogs;
    users = (await import('../src/models/users.js')).users;

    const cleanerA = await insertCleaner(cleanerAName);
    const cleanerB = await insertCleaner(cleanerBName);
    shiftA = await insertShift(cleanerA, '2099-01-15', '08:00:00', '10:00:00', 'Terjadwal');
    shiftB = await insertShift(cleanerB, '2099-01-15', '08:00:00', '09:00:00', 'Selesai');
    shiftC = await insertShift(cleanerA, '2099-01-14', '09:00:00', '11:00:00', 'Terjadwal');
  });

  afterAll(async () => {
    try {
      if (db) {
        if (shiftIds.length) {
          await db
            .delete(adminAuditLogs)
            .where(
              and(
                eq(adminAuditLogs.entityType, 'schedules'),
                inArray(adminAuditLogs.entityId, shiftIds),
              ),
            );
          await db.delete(staffShifts).where(inArray(staffShifts.id, shiftIds));
        }
        if (cleanerIds.length) {
          await db.delete(cleaners).where(inArray(cleaners.id, cleanerIds));
        }
        if (userIds.length) {
          await db.delete(users).where(inArray(users.id, userIds));
        }
      }
    } finally {
      if (closeDatabase) await closeDatabase();
    }
  });

  it('memproyeksikan DTO lengkap dengan urutan tanggal, mulai, dan id', async () => {
    const ours = (await repo.listSchedules()).filter((item) =>
      shiftIds.includes(Number(item.id)),
    );

    expect(ours).toEqual([
      {
        id: String(shiftB),
        isDaily: false,
        date: '2099-01-15',
        time: '08.00–09.00 WIB',
        staff: cleanerBName,
        status: 'Selesai',
      },
      {
        id: String(shiftA),
        isDaily: false,
        date: '2099-01-15',
        time: '08.00–10.00 WIB',
        staff: cleanerAName,
        status: 'Terjadwal',
      },
      {
        id: String(shiftC),
        isDaily: false,
        date: '2099-01-14',
        time: '09.00–11.00 WIB',
        staff: cleanerAName,
        status: 'Terjadwal',
      },
    ]);
  });

  it('mengembalikan satu DTO dari findSchedule dengan nama cleaner hasil join', async () => {
    await expect(repo.findSchedule(shiftA)).resolves.toEqual({
      isDaily: false,
      id: String(shiftA),
      date: '2099-01-15',
      time: '08.00–10.00 WIB',
      staff: cleanerAName,
      status: 'Terjadwal',
    });
  });

  it('hides assigned shifts and prevents new shifts during training', async () => {
    const name = 'QA Training ' + stamp;
    const id = await insertCleaner(name);
    const shift = await insertShift(id, '2099-01-20', '08:00:00', '09:00:00', 'Terjadwal');
    const staffService = await import('../src/services/staff.service.js');
    await db.update(cleaners).set({ skills: '["Old service"]' }).where(eq(cleaners.id, id));
    await expect(repo.findSchedule(shift)).resolves.toMatchObject({ staff: name });
    await expect(staffService.updateStaffById(id, { status: 'Masa Training' })).resolves.toMatchObject({ skills: [] });
    await expect(repo.findSchedule(shift)).resolves.toBeNull();
    expect((await repo.listSchedules()).some((item) => item.id === String(shift))).toBe(false);
    await expect(scheduleService.insertSchedule({
      staff: name, date: '2099-01-21', time: '08:00-09:00', status: 'Terjadwal',
    })).rejects.toThrow('STAFF_NOT_FOUND');
    const [stored] = await db.select({ skills: cleaners.skills }).from(cleaners).where(eq(cleaners.id, id));
    expect(stored?.skills).toBe('[]');
    expect(await repo.findShiftState(shift)).not.toBeNull();
  });

  it('mengembalikan null untuk jadwal yang tidak ditemukan', async () => {
    await expect(repo.findSchedule(999_999_999)).resolves.toBeNull();
  });

  it('menyimpan jadwal lewat service beserta audit create', async () => {
    const staff = `QA Schedule Write ${stamp}`;
    const cleanerId = await insertCleaner(staff);
    const actor = await insertAdmin(`QA Schedule Admin ${stamp}`);

    const created = await scheduleService.insertSchedule(
      { date: '2099-02-10', time: '08.00–10.00', staff, status: 'Terjadwal' },
      actor,
    );
    const shiftId = Number(created.id);
    shiftIds.push(shiftId);

    expect(created).toEqual({
      isDaily: false,
      id: String(shiftId),
      date: '2099-02-10',
      time: '08.00–10.00 WIB',
      staff,
      status: 'Terjadwal',
    });

    const rows = await db
      .select({ cleanerId: staffShifts.cleanerId })
      .from(staffShifts)
      .where(eq(staffShifts.id, shiftId));
    expect(rows[0]?.cleanerId).toBe(cleanerId);

    const audits = await auditsFor(shiftId);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.action).toBe('create');
    expect(audits[0]?.entityType).toBe('schedules');
    expect(audits[0]?.adminId).toBe(actor);
    expect(parseJson(audits[0]?.oldValues)).toBeNull();
    const after = parseJson(audits[0]?.newValues);
    expect(after?.summary).toBe('Buat jadwal baru');
    expect(after?.staff).toBe(staff);
  });

  it('menolak INVALID_TIME dan tidak menyimpan jadwal', async () => {
    const staff = `QA Schedule BadTime ${stamp}`;
    await insertCleaner(staff);
    await expect(
      scheduleService.insertSchedule({
        date: '2099-02-11',
        time: '25.00–26.00',
        staff,
        status: 'Terjadwal',
      }),
    ).rejects.toThrow('INVALID_TIME');
  });

  it('menolak STAFF_NOT_FOUND untuk cleaner yang tidak ada', async () => {
    await expect(
      scheduleService.insertSchedule({
        date: '2099-02-11',
        time: '08.00–09.00',
        staff: `QA Schedule Missing ${stamp}`,
        status: 'Terjadwal',
      }),
    ).rejects.toThrow('STAFF_NOT_FOUND');
  });

  it('menolak SHIFT_CONFLICT, mengizinkan Nonaktif dan staff lain', async () => {
    const staff = `QA Schedule Overlap ${stamp}`;
    await insertCleaner(staff);
    const first = await scheduleService.insertSchedule({
      date: '2099-02-12',
      time: '08.00–10.00',
      staff,
      status: 'Terjadwal',
    });
    shiftIds.push(Number(first.id));

    await expect(
      scheduleService.insertSchedule({
        date: '2099-02-12',
        time: '09.00–11.00',
        staff,
        status: 'Terjadwal',
      }),
    ).rejects.toThrow('SHIFT_CONFLICT');

    const inactive = await scheduleService.insertSchedule({
      date: '2099-02-12',
      time: '09.00–11.00',
      staff,
      status: 'Nonaktif',
    });
    shiftIds.push(Number(inactive.id));

    const otherStaff = `QA Schedule Overlap B ${stamp}`;
    await insertCleaner(otherStaff);
    const other = await scheduleService.insertSchedule({
      date: '2099-02-12',
      time: '09.00–11.00',
      staff: otherStaff,
      status: 'Terjadwal',
    });
    shiftIds.push(Number(other.id));
  });

  it('memperbarui jadwal dan menulis audit update dengan before/after', async () => {
    const staff = `QA Schedule Update ${stamp}`;
    await insertCleaner(staff);
    const actor = await insertAdmin(`QA Schedule Admin U ${stamp}`);
    const created = await scheduleService.insertSchedule({
      date: '2099-02-13',
      time: '08.00–10.00',
      staff,
      status: 'Terjadwal',
    });
    const shiftId = Number(created.id);
    shiftIds.push(shiftId);

    const updated = await scheduleService.updateScheduleById(
      shiftId,
      { time: '09.00–11.00', status: 'Selesai' },
      actor,
    );
    expect(updated).toEqual({
      isDaily: false,
      id: String(shiftId),
      date: '2099-02-13',
      time: '09.00–11.00 WIB',
      staff,
      status: 'Selesai',
    });

    const audits = await auditsFor(shiftId);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.action).toBe('update');
    expect(parseJson(audits[0]?.oldValues)?.time).toBe('08.00–10.00 WIB');
    expect(parseJson(audits[0]?.newValues)?.time).toBe('09.00–11.00 WIB');
  });

  it('tidak menulis audit bila update tidak mengubah nilai', async () => {
    const staff = `QA Schedule Noop ${stamp}`;
    await insertCleaner(staff);
    const created = await scheduleService.insertSchedule({
      date: '2099-02-14',
      time: '08.00–10.00',
      staff,
      status: 'Terjadwal',
    });
    const shiftId = Number(created.id);
    shiftIds.push(shiftId);

    const updated = await scheduleService.updateScheduleById(shiftId, { time: '08.00–10.00' });
    expect(updated).toEqual(created);
    await expect(auditsFor(shiftId)).resolves.toHaveLength(0);
  });

  it('menolak SHIFT_CONFLICT saat update dan mempertahankan nilai lama', async () => {
    const staffA = `QA Schedule Conflict A ${stamp}`;
    const staffB = `QA Schedule Conflict B ${stamp}`;
    await insertCleaner(staffA);
    await insertCleaner(staffB);
    const a = await scheduleService.insertSchedule({
      date: '2099-02-15',
      time: '08.00–10.00',
      staff: staffA,
      status: 'Terjadwal',
    });
    const b = await scheduleService.insertSchedule({
      date: '2099-02-15',
      time: '11.00–12.00',
      staff: staffB,
      status: 'Terjadwal',
    });
    shiftIds.push(Number(a.id), Number(b.id));

    await expect(
      scheduleService.updateScheduleById(Number(a.id), { time: '11.00–12.00', staff: staffB }),
    ).rejects.toThrow('SHIFT_CONFLICT');

    await expect(scheduleService.findSchedule(Number(a.id))).resolves.toEqual(a);

    // Positive control: jam sama dengan cleaner berbeda tidak bentrok.
    const parallel = await scheduleService.insertSchedule({
      date: '2099-02-15',
      time: '08.00–10.00',
      staff: staffB,
      status: 'Terjadwal',
    });
    shiftIds.push(Number(parallel.id));
  });

  it('menolak STAFF_NOT_FOUND saat update dan mengembalikan null untuk id hilang', async () => {
    const staff = `QA Schedule MissingStaff ${stamp}`;
    await insertCleaner(staff);
    const created = await scheduleService.insertSchedule({
      date: '2099-02-16',
      time: '08.00–10.00',
      staff,
      status: 'Terjadwal',
    });
    const shiftId = Number(created.id);
    shiftIds.push(shiftId);

    await expect(
      scheduleService.updateScheduleById(shiftId, { staff: `QA Schedule Absent ${stamp}` }),
    ).rejects.toThrow('STAFF_NOT_FOUND');
    await expect(scheduleService.updateScheduleById(999_999_999, { status: 'Selesai' })).resolves.toBeNull();
  });

  it('menghapus jadwal, menulis audit delete, dan menolak id hilang', async () => {
    const staff = `QA Schedule Delete ${stamp}`;
    await insertCleaner(staff);
    const actor = await insertAdmin(`QA Schedule Admin D ${stamp}`);
    const created = await scheduleService.insertSchedule({
      date: '2099-02-17',
      time: '08.00–10.00',
      staff,
      status: 'Terjadwal',
    });
    const shiftId = Number(created.id);
    shiftIds.push(shiftId);

    await expect(scheduleService.deleteScheduleById(shiftId, actor)).resolves.toBe(true);
    const rows = await db
      .select({ id: staffShifts.id })
      .from(staffShifts)
      .where(eq(staffShifts.id, shiftId));
    expect(rows).toHaveLength(0);

    const audits = await auditsFor(shiftId);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.action).toBe('delete');
    expect(parseJson(audits[0]?.oldValues)?.staff).toBe(staff);
    expect(parseJson(audits[0]?.newValues)?.summary).toBe('Hapus jadwal');

    await expect(scheduleService.deleteScheduleById(shiftId)).resolves.toBe(false);
  });

  it('merollback jadwal bila audit gagal dalam transaksi yang sama', async () => {
    const staff = `QA Schedule Rollback ${stamp}`;
    const cleanerId = await insertCleaner(staff);

    await expect(
      scheduleService.insertSchedule(
        { date: '2099-02-18', time: '08.00–10.00', staff, status: 'Terjadwal' },
        999_999_999,
      ),
    ).rejects.toThrow();

    const rows = await db
      .select({ id: staffShifts.id })
      .from(staffShifts)
      .where(eq(staffShifts.cleanerId, cleanerId));
    expect(rows).toHaveLength(0);
  });
});
