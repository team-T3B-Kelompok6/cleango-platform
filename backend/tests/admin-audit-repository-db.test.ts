import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RowDataPacket } from 'mysql2';
import type { Pool } from 'mysql2/promise';
import { count, eq, inArray } from 'drizzle-orm';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';
import type { AuditExecutor } from '../src/types/admin-audit.js';

const enabled = process.env.RUN_DB_TESTS === '1';
const suite = enabled ? describe : describe.skip;

type DbConfig = typeof import('../src/config/database.js');
type RepoModule = typeof import('../src/repositories/admin-audit.repository.js');
type ServiceModule = typeof import('../src/services/admin-audit.service.js');
type AdminAuditLogsModel = typeof import('../src/models/admin-audit-logs.js');
type UsersModel = typeof import('../src/models/users.js');
type Tx = Parameters<Parameters<DbConfig['db']['transaction']>[0]>[0];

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

suite('admin audit repository QA (RUN_DB_TESTS=1)', () => {
  let pool: Pool;
  let closeDatabase: (() => Promise<void>) | null = null;
  let db: DbConfig['db'];
  let repo: ReturnType<RepoModule['createAdminAuditRepository']>;
  let service: ReturnType<ServiceModule['createAdminAuditService']>;
  let createRepository: RepoModule['createAdminAuditRepository'];
  let createService: ServiceModule['createAdminAuditService'];
  let adminAuditLogs: AdminAuditLogsModel['adminAuditLogs'];
  let users: UsersModel['users'];
  let seedAdmin = { id: 0, name: '' };
  const auditIds: number[] = [];

  async function insertFixture(values: {
    adminId: number | null;
    action: string;
    entityType: string;
    entityId: number | null;
    oldValues: unknown;
    newValues: Record<string, unknown>;
    ipAddress: string | null;
    createdAt: Date;
  }): Promise<number> {
    const [result] = await db.insert(adminAuditLogs).values(values);
    const id = Number(result.insertId);
    auditIds.push(id);
    return id;
  }

  beforeAll(async () => {
    readQaConfig();
    const poolModule = await import('../src/lib/db.js');
    const databaseModule = await import('../src/config/database.js');
    pool = poolModule.pool;
    db = databaseModule.db;
    closeDatabase = databaseModule.closeDatabase;
    await assertQaInstance(pool);

    const repositoryModule = await import('../src/repositories/admin-audit.repository.js');
    const serviceModule = await import('../src/services/admin-audit.service.js');
    createRepository = repositoryModule.createAdminAuditRepository;
    createService = serviceModule.createAdminAuditService;
    repo = createRepository(databaseModule.database);
    service = createService(repo);
    adminAuditLogs = (await import('../src/models/admin-audit-logs.js')).adminAuditLogs;
    users = (await import('../src/models/users.js')).users;

    // Admin seed hanya dibaca; tidak ada insert/update akun.
    const [adminRow] = await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(eq(users.email, 'admin@cleango.id'))
      .limit(1);
    if (!adminRow) throw new Error('admin seed QA tidak ditemukan');
    seedAdmin = { id: Number(adminRow.id), name: String(adminRow.name) };
  });

  afterAll(async () => {
    try {
      if (db && auditIds.length) {
        await db.delete(adminAuditLogs).where(inArray(adminAuditLogs.id, auditIds));
      }
    } finally {
      if (closeDatabase) await closeDatabase();
    }
  });

  it('menyimpan sanitasi legacy dan memetakan DTO beserta admins', async () => {
    const id = await service.writeAudit({
      adminId: seedAdmin.id,
      action: 'update',
      entityType: 'schedules',
      entityId: 777,
      summary: 'Ubah jadwal'.repeat(50),
      before: { date: '2026-10-20', token: 'rahasia', password: 'x' },
      after: { date: '2026-10-21', staff: { name: 'Ani', secret: 'z' } },
      ipAddress: '127.0.0.1',
    });
    auditIds.push(id);

    const [row] = await db
      .select()
      .from(adminAuditLogs)
      .where(eq(adminAuditLogs.id, id))
      .limit(1);
    expect(row?.action).toBe('update');
    expect(row?.entityType).toBe('schedules');
    expect(row?.ipAddress).toBe('127.0.0.1');
    expect(parseJson(row?.oldValues)?.date).toBe('2026-10-20');
    expect(parseJson(row?.oldValues)?.token).toBeUndefined();
    expect(parseJson(row?.oldValues)?.password).toBeUndefined();
    const after = parseJson(row?.newValues);
    expect(after?.summary).toHaveLength(300);
    expect(after?.date).toBe('2026-10-21');
    expect((after?.staff as Record<string, unknown>)?.name).toBe('Ani');
    expect((after?.staff as Record<string, unknown>)?.secret).toBeUndefined();

    const page = await service.listAudit({ page: 1 });
    const entry = page.data.find((item) => item.id === String(id));
    expect(entry).toMatchObject({
      id: String(id),
      admin: { id: String(seedAdmin.id), name: seedAdmin.name },
      action: 'update',
      entityType: 'schedules',
      entityId: '777',
    });
    expect(entry?.summary).toHaveLength(300);
    expect(entry?.before).toMatchObject({ date: '2026-10-20' });
    expect(entry?.before?.token).toBeUndefined();
    expect(entry?.after).toMatchObject({ date: '2026-10-21' });
    expect(entry?.after?.summary).toBeUndefined();
    expect(page.meta.pageSize).toBe(8);
    expect(page.admins.some((admin) => admin.id === String(seedAdmin.id))).toBe(true);
  });

  it('menolak aksi tidak dikenal tanpa menulis baris', async () => {
    const [before] = await db.select({ total: count() }).from(adminAuditLogs);
    const totalBefore = Number(before?.total ?? 0);
    await expect(
      service.writeAudit({
        adminId: seedAdmin.id,
        action: 'purge',
        entityType: 'users',
        entityId: 1,
        summary: 'QA Audit Invalid',
      }),
    ).rejects.toThrow('Aksi audit tidak dikenal');
    const [after] = await db.select({ total: count() }).from(adminAuditLogs);
    expect(Number(after?.total ?? 0)).toBe(totalBefore);
  });

  it('memfilter rentang WIB, admin, aksi, dan pencarian ringkas', async () => {
    const inside = await insertFixture({
      adminId: seedAdmin.id,
      action: 'create',
      entityType: 'users',
      entityId: 101,
      oldValues: null,
      newValues: { summary: 'QA Audit Masuk' },
      ipAddress: null,
      createdAt: new Date('2026-10-20T00:00:00.000Z'),
    });
    const outside = await insertFixture({
      adminId: seedAdmin.id,
      action: 'delete',
      entityType: 'users',
      entityId: 102,
      oldValues: null,
      newValues: { summary: 'QA Audit Luar' },
      ipAddress: null,
      createdAt: new Date('2026-10-21T00:00:00.000Z'),
    });

    const ranged = await service.listAudit({ from: '2026-10-20', to: '2026-10-20', page: 1 });
    const rangedIds = ranged.data.map((item) => item.id);
    expect(rangedIds).toContain(String(inside));
    expect(rangedIds).not.toContain(String(outside));

    const byAction = await service.listAudit({ action: 'delete', page: 1 });
    const actionIds = byAction.data.map((item) => item.id);
    expect(actionIds).toContain(String(outside));
    expect(actionIds).not.toContain(String(inside));
    expect(byAction.data.every((item) => item.action === 'delete')).toBe(true);

    const byAdmin = await service.listAudit({ adminId: String(seedAdmin.id), page: 1 });
    expect(byAdmin.data.length).toBeGreaterThan(0);
    expect(byAdmin.data.every((item) => item.admin.id === String(seedAdmin.id))).toBe(true);

    const searched = await service.listAudit({ q: 'Masuk', page: 1 });
    const searchedIds = searched.data.map((item) => item.id);
    expect(searchedIds).toContain(String(inside));
    expect(searchedIds).not.toContain(String(outside));
  });

  it('menjaga pageSize 8, total, dan halaman tidak valid menjadi 1', async () => {
    for (let index = 0; index < 9; index += 1) {
      await insertFixture({
        adminId: seedAdmin.id,
        action: 'login',
        entityType: 'users',
        entityId: 200 + index,
        oldValues: null,
        newValues: { summary: `QA Audit Page ${index}` },
        ipAddress: null,
        createdAt: new Date(Date.UTC(2026, 9, 22, 0, 0, index)),
      });
    }

    const first = await service.listAudit({ q: 'QA Audit Page', from: '2026-10-22', to: '2026-10-23', page: 1 });
    expect(first.data).toHaveLength(8);
    expect(first.meta).toEqual({ total: 9, page: 1, pageSize: 8 });

    const second = await service.listAudit({ q: 'QA Audit Page', from: '2026-10-22', to: '2026-10-23', page: 2 });
    expect(second.data).toHaveLength(1);
    expect(second.meta.page).toBe(2);

    const invalid = await service.listAudit({ q: 'QA Audit Page', from: '2026-10-22', to: '2026-10-23', page: 0 });
    expect(invalid.meta.page).toBe(1);
  });

  it('menjaga paritas null: before kosong tersimpan JSON null, bukan SQL NULL', async () => {
    const id = await service.writeAudit({
      adminId: seedAdmin.id,
      action: 'create',
      entityType: 'users',
      entityId: 557,
      summary: 'QA Audit Null Parity',
    });
    auditIds.push(id);

    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT old_values IS NULL AS is_null, JSON_TYPE(old_values) AS json_type FROM admin_audit_logs WHERE id = ?',
      [id],
    );
    const meta = rows[0];
    if (!meta) throw new Error('baris meta admin_audit_logs tidak ditemukan');
    expect(Number(meta.is_null)).toBe(0);
    expect(meta.json_type).toBe('NULL');

    const page = await service.listAudit({ q: 'QA Audit Null Parity', page: 1 });
    const entry = page.data.find((item) => item.id === String(id));
    expect(entry?.before).toBeNull();
  });

  it('commit dan rollback transaksi pemanggil menggunakan executor TX yang sama', async () => {
    let committedId = 0;
    await db.transaction(async (tx) => {
      const executor: AuditExecutor = {
        select: tx.select.bind(tx),
        selectDistinct: tx.selectDistinct.bind(tx),
        insert: tx.insert.bind(tx),
      };
      const txService = createService(createRepository(executor));
      committedId = await txService.writeAudit({
        adminId: seedAdmin.id,
        action: 'create',
        entityType: 'users',
        entityId: 555,
        summary: 'QA Audit Commit',
      });
    });
    auditIds.push(committedId);

    const committedRows = await db
      .select()
      .from(adminAuditLogs)
      .where(eq(adminAuditLogs.id, committedId))
      .limit(1);
    expect(committedRows).toHaveLength(1);
    expect(committedRows[0]?.action).toBe('create');
    const committedPage = await service.listAudit({ q: 'QA Audit Commit', page: 1 });
    const committedEntry = committedPage.data.find((item) => item.id === String(committedId));
    expect(committedEntry?.entityId).toBe('555');
    expect(committedEntry?.summary).toBe('QA Audit Commit');

    let rolledId = 0;
    await expect(
      db.transaction(async (tx) => {
        const executor: AuditExecutor = {
          select: tx.select.bind(tx),
          selectDistinct: tx.selectDistinct.bind(tx),
          insert: tx.insert.bind(tx),
        };
        const txService = createService(createRepository(executor));
        rolledId = await txService.writeAudit({
          adminId: seedAdmin.id,
          action: 'create',
          entityType: 'users',
          entityId: 556,
          summary: 'QA Audit Rollback',
        });
        const [inside] = await tx
          .select({ id: adminAuditLogs.id })
          .from(adminAuditLogs)
          .where(eq(adminAuditLogs.id, rolledId))
          .limit(1);
        expect(inside?.id).toBe(rolledId);
        throw new Error('ROLLBACK_TEST');
      }),
    ).rejects.toThrow('ROLLBACK_TEST');
    await expect(
      db.select({ id: adminAuditLogs.id }).from(adminAuditLogs).where(eq(adminAuditLogs.id, rolledId)),
    ).resolves.toHaveLength(0);
  });
});
