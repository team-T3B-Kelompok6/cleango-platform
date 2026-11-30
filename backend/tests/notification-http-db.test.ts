import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

// Suite ini khusus database QA; tanpa RUN_DB_TESTS=1 semua tes di-skip.
const describeDb = describe.skipIf(process.env.RUN_DB_TESTS !== '1');

type App = ReturnType<typeof import('../src/app.js')['createApp']>;
type Database = typeof import('../src/config/database.js')['database'];
type UsersTable = typeof import('../src/models/users.js')['users'];
type NotificationsTable = typeof import('../src/models/notifications.js')['notifications'];

const FIXTURE_CREATED_AT = new Date('2026-10-20T00:00:00.000Z');
const TITLE_A = 'Notifikasi QA A';
const TITLE_B = 'Notifikasi QA B';

let app: App;
let compiledDb: Database;
let users: UsersTable;
let notifications: NotificationsTable;
let closeDatabase: (() => Promise<void>) | undefined;
let qaVerified = false;

let tokenA: string;
let adminToken: string;
let notifAId: number;
let notifBId: number;
let notifIds: number[] = [];
let userIds: number[] = [];

async function insertUser(email: string, name: string): Promise<number> {
  const [result] = await compiledDb.insert(users).values({
    name,
    email,
    passwordHash: 'qa-notif-hash',
    phone: null,
    role: 'customer',
    isActive: true,
  });
  const id = Number(result.insertId);
  userIds.push(id);
  return id;
}

async function insertNotification(
  recipientUserId: number,
  title: string,
  message: string,
): Promise<number> {
  const [result] = await compiledDb.insert(notifications).values({
    recipientUserId,
    bookingId: null,
    type: 'system',
    title,
    message,
    isRead: false,
    createdAt: FIXTURE_CREATED_AT,
  });
  const id = Number(result.insertId);
  notifIds.push(id);
  return id;
}

describeDb('notifikasi HTTP — database QA', () => {
  beforeAll(async () => {
    const qa = readQaConfig();
    process.env.DB_HOST = qa.host;
    process.env.DB_PORT = String(qa.port);
    process.env.DB_NAME = qa.database;
    process.env.DB_USER = qa.user;
    process.env.DB_PASSWORD = qa.password;

    const config = await import('../dist/src/config/database.js');
    compiledDb = config.database;
    closeDatabase = config.closeDatabase;
    await assertQaInstance(compiledDb.$client);
    qaVerified = true;

    users = (await import('../dist/src/models/users.js')).users;
    notifications = (await import('../dist/src/models/notifications.js')).notifications;
    const userModel = await import('../dist/src/modules/auth/user.model.js');
    const { createAccessToken } = await import('../dist/src/lib/jwt.js');

    userIds = [];
    notifIds = [];

    const stamp = `${process.pid}-${Date.now()}`;
    const emailA = `qa-notif-a-${stamp}@example.invalid`;
    const emailB = `qa-notif-b-${stamp}@example.invalid`;
    const idA = await insertUser(emailA, 'QA Notif A');
    const idB = await insertUser(emailB, 'QA Notif B');

    notifAId = await insertNotification(idA, TITLE_A, 'Pesan sintetis A');
    notifBId = await insertNotification(idB, TITLE_B, 'Pesan sintetis B');

    const userA = await userModel.findUserByEmail(emailA);
    if (!userA) throw new Error('User A fixture tidak ditemukan');
    tokenA = createAccessToken(userA);

    const [adminRow] = await compiledDb
      .select()
      .from(users)
      .where(eq(users.role, 'admin'))
      .limit(1);
    if (!adminRow) throw new Error('Admin QA tidak tersedia');
    const admin = await userModel.findUserByEmail(adminRow.email);
    if (!admin) throw new Error('Admin QA gagal dibaca');
    adminToken = createAccessToken(admin);

    const { createApp } = await import('../dist/src/app.js');
    app = createApp();
  });

  beforeEach(async () => {
    if (!qaVerified || notifIds.length === 0) return;
    await compiledDb
      .update(notifications)
      .set({ isRead: false, readAt: null })
      .where(inArray(notifications.id, notifIds));
  });

  afterAll(async () => {
    try {
      if (qaVerified && compiledDb) {
        if (notifIds.length > 0) {
          await compiledDb
            .delete(notifications)
            .where(inArray(notifications.id, notifIds.filter((id) => id > 0)));
        }
        if (userIds.length > 0) {
          await compiledDb
            .delete(users)
            .where(inArray(users.id, userIds.filter((id) => id > 0)));
        }
      }
    } finally {
      if (closeDatabase) await closeDatabase();
    }
  });

  it('GET tanpa token: 401', async () => {
    const response = await request(app).get('/api/customer/notifications');
    expect(response.status).toBe(401);
  });

  it('GET admin: 403', async () => {
    const response = await request(app)
      .get('/api/customer/notifications')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(response.status).toBe(403);
  });

  it('PATCH tanpa token: 401', async () => {
    const response = await request(app).patch(`/api/customer/notifications/${notifAId}/read`);
    expect(response.status).toBe(401);
  });

  it('PATCH admin: 403', async () => {
    const response = await request(app)
      .patch(`/api/customer/notifications/${notifAId}/read`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(response.status).toBe(403);
  });

  it('GET customer A: DTO 7 kunci, meta.unread 1, notif B tidak bocor', async () => {
    const response = await request(app)
      .get('/api/customer/notifications')
      .set('Authorization', `Bearer ${tokenA}`);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.body).toEqual({
      data: [
        {
          id: String(notifAId),
          type: 'system',
          title: TITLE_A,
          message: 'Pesan sintetis A',
          isRead: false,
          createdAt: FIXTURE_CREATED_AT.toISOString(),
          bookingId: null,
        },
      ],
      meta: { unread: 1, unreadByCategory: { orders: 1, promo: 0 } },
    });
    expect(Object.keys(response.body).sort()).toEqual(['data', 'meta']);
    expect(JSON.stringify(response.body)).not.toContain(TITLE_B);
  });

  it('PATCH notif B oleh A: 404, row B tetap unread dan readAt null', async () => {
    const response = await request(app)
      .patch(`/api/customer/notifications/${notifBId}/read`)
      .set('Authorization', `Bearer ${tokenA}`);

    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.body).toEqual({
      message: 'Notifikasi tidak ditemukan.',
      code: 'APP_ERROR',
    });

    const [row] = await compiledDb
      .select()
      .from(notifications)
      .where(eq(notifications.id, notifBId))
      .limit(1);
    expect(row.isRead).toBe(false);
    expect(row.readAt).toBeNull();
  });

  it('PATCH notif A oleh A: 200 message, lalu GET unread 0/isRead true dan readAt terisi', async () => {
    const patch = await request(app)
      .patch(`/api/customer/notifications/${notifAId}/read`)
      .set('Authorization', `Bearer ${tokenA}`);

    expect(patch.status).toBe(200);
    expect(patch.headers['content-type']).toMatch(/application\/json/);
    expect(patch.body).toEqual({ message: 'Notifikasi ditandai sudah dibaca.' });

    const get = await request(app)
      .get('/api/customer/notifications')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(get.status).toBe(200);
    expect(get.body.meta.unread).toBe(0);
    expect(get.body.data[0].isRead).toBe(true);

    const [row] = await compiledDb
      .select()
      .from(notifications)
      .where(eq(notifications.id, notifAId))
      .limit(1);
    expect(row.readAt).not.toBeNull();
  });

  it('PATCH id tidak valid: 400 VALIDATION_ERROR', async () => {
    const response = await request(app)
      .patch('/api/customer/notifications/bukan-id/read')
      .set('Authorization', `Bearer ${tokenA}`);

    expect(response.status).toBe(400);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.body).toEqual({
      message: 'ID notifikasi tidak valid',
      code: 'VALIDATION_ERROR',
    });
  });

  it('PATCH id tidak ada: 404 APP_ERROR', async () => {
    const response = await request(app)
      .patch('/api/customer/notifications/999999999/read')
      .set('Authorization', `Bearer ${tokenA}`);

    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.body).toEqual({
      message: 'Notifikasi tidak ditemukan.',
      code: 'APP_ERROR',
    });
  });
});
