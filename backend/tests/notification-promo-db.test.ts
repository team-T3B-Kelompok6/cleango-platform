import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import 'dotenv/config';
import mysql from 'mysql2/promise';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import type { Promo } from '../src/modules/promo/promo.model.js';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

const notifyPromoBroadcast = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('../src/lib/firebase-push.js', () => ({ notifyPromoBroadcast }));

const enabled = process.env.DB_NAME === 'cleango' && process.env.RUN_DB_TESTS === '1';
const suite = enabled ? describe : describe.skip;

suite('promo notifications and retention against the database (RUN_DB_TESTS=1)', () => {
  let db: mysql.Connection;
  let qaVerified = false;
  let activeCustomer = 0;
  let inactiveCustomer = 0;
  let adminId = 0;
  let currentPromo = 0;
  let expiredPromo = 0;
  const scheduledPromoIds: number[] = [];

  beforeAll(async () => {
    db = await mysql.createConnection(readQaConfig());
    await assertQaInstance(db);
    qaVerified = true;
    const [seedAdmins] = await db.query<RowDataPacket[]>(
      "SELECT id FROM users WHERE email = ? AND role = 'admin'", ['admin@cleango.id'],
    );
    adminId = Number(seedAdmins[0]?.id ?? 0);
    const stamp = Date.now();
    const [active] = await db.execute<ResultSetHeader>(
      `INSERT INTO users (name, email, password_hash, role, is_active)
       VALUES ('uji-promo-active', ?, 'x', 'customer', TRUE)`,
      [`uji-promo-active-${stamp}@test.local`],
    );
    activeCustomer = Number(active.insertId);
    const [inactive] = await db.execute<ResultSetHeader>(
      `INSERT INTO users (name, email, password_hash, role, is_active)
       VALUES ('uji-promo-inactive', ?, 'x', 'customer', FALSE)`,
      [`uji-promo-inactive-${stamp}@test.local`],
    );
    inactiveCustomer = Number(inactive.insertId);

    const [current] = await db.execute<ResultSetHeader>(
      `INSERT INTO promos
         (code, name, discount_type, discount_value, minimum_order, starts_at, ends_at,
          is_active, scope, service_ids, per_customer_limit, stackable)
       VALUES (?, 'Promo Aktif', 'percentage', 20, 0,
         DATE_SUB(NOW(), INTERVAL 1 DAY), DATE_ADD(NOW(), INTERVAL 1 DAY),
         TRUE, 'all', '[]', 1, FALSE)`,
      [`AKTIF${stamp}`],
    );
    currentPromo = Number(current.insertId);
    const [expired] = await db.execute<ResultSetHeader>(
      `INSERT INTO promos
         (code, name, discount_type, discount_value, minimum_order, starts_at, ends_at,
          is_active, scope, service_ids, per_customer_limit, stackable)
       VALUES (?, 'Promo Lama', 'fixed', 10000, 0,
         DATE_SUB(NOW(), INTERVAL 10 DAY), DATE_SUB(NOW(), INTERVAL 2 DAY),
         TRUE, 'all', '[]', 1, FALSE)`,
      [`LAMA${stamp}`],
    );
    expiredPromo = Number(expired.insertId);
  });

  afterAll(async () => {
    try {
    if (qaVerified) {
      await db.query('DELETE FROM notifications WHERE promo_id IN (?)', [
        [currentPromo, expiredPromo, ...scheduledPromoIds],
      ]);
      await db.query('DELETE FROM notifications WHERE recipient_user_id IN (?)', [
        [activeCustomer, inactiveCustomer],
      ]);
      await db.query('DELETE FROM promos WHERE id IN (?)', [
        [currentPromo, expiredPromo, ...scheduledPromoIds],
      ]);
      const customerIds = [activeCustomer, inactiveCustomer].filter((id) => id > 0);
      if (customerIds.length) await db.query("DELETE FROM users WHERE id IN (?) AND role = 'customer'", [customerIds]);
    }
    } finally { if (db) await db.end(); }
  });

  function promo(id: number, name: string, code: string): Promo {
    return {
      id: String(id),
      name,
      code,
      discountType: 'percentage',
      discountValue: 20,
      maxDiscount: null,
      minPurchase: 0,
      scope: 'all',
      serviceIds: [],
      startsOn: '2026-10-01',
      endsOn: '2026-12-31',
      usageLimit: null,
      perCustomerLimit: 1,
      stackable: false,
      active: true,
    };
  }

  it('notifies only active customers and hides expired promo notifications', async () => {
    const { upsertPromoNotifications, listNotifications, countUnreadNotifications } =
      await import('../src/modules/notifications/notification.model.js');

    await upsertPromoNotifications(promo(currentPromo, 'Promo Aktif', 'AKTIF'));
    await upsertPromoNotifications(promo(expiredPromo, 'Promo Lama', 'LAMA'));

    const activeRows = await listNotifications(activeCustomer);
    expect(activeRows).toHaveLength(1);
    expect(activeRows[0]?.type).toBe('promo');
    expect(activeRows[0]?.title).toContain('Promo Aktif');
    expect(await countUnreadNotifications(activeCustomer)).toBe(1);

    expect(await listNotifications(inactiveCustomer)).toEqual([]);
    if (adminId) expect(await listNotifications(adminId)).toEqual([]);
  });

  it('does not duplicate notifications when the same promo is broadcast again', async () => {
    const { upsertPromoNotifications, listNotifications } = await import(
      '../src/modules/notifications/notification.model.js'
    );
    await upsertPromoNotifications(promo(currentPromo, 'Promo Aktif', 'AKTIF'));
    const rows = await listNotifications(activeCustomer);
    expect(rows.filter((row) => row.type === 'promo')).toHaveLength(1);
  });

  it('deletes notifications older than one month', async () => {
    const { purgeOldNotifications, listNotifications } = await import(
      '../src/modules/notifications/notification.model.js'
    );
    await db.execute(
      `INSERT INTO notifications
         (recipient_user_id, type, title, message, created_at)
       VALUES (?, 'system', 'Lama', 'Notifikasi lama', DATE_SUB(NOW(), INTERVAL 2 MONTH))`,
      [activeCustomer],
    );
    const deleted = await purgeOldNotifications();
    expect(deleted).toBeGreaterThanOrEqual(1);
    const rows = await listNotifications(activeCustomer);
    expect(rows.some((row) => row.title === 'Lama')).toBe(false);
    expect(rows.some((row) => row.type === 'promo')).toBe(true);
  });

  it('waits until the WIB start day and announces once across concurrent schedulers', async () => {
    const { database } = await import('../src/config/database.js');
    const { announceScheduledPromos } = await import('../src/services/notification.service.js');
    const { findPromo, listActivePromos, listPromoBanners, deletePromoById } =
      await import('../src/services/promo.service.js');
    const { listNotifications, upsertPromoNotifications, markNotificationRead } =
      await import('../src/modules/notifications/notification.model.js');
    for (const label of ['Terjadwal', 'Nonaktif', 'Dihapus']) {
      const [row] = await db.execute<ResultSetHeader>(`
        INSERT INTO promos (code, name, discount_type, discount_value, starts_at, ends_at, banner_url)
        VALUES (?, ?, 'percentage', 10,
          DATE(UTC_TIMESTAMP() + INTERVAL 7 HOUR) + INTERVAL 1 DAY,
          DATE(UTC_TIMESTAMP() + INTERVAL 7 HOUR) + INTERVAL 3 DAY,
          'https://example.invalid/banner.webp')
      `, [`QA-${label}-${Date.now()}`, label]);
      scheduledPromoIds.push(Number(row.insertId));
    }
    const [due, disabled, deleted] = scheduledPromoIds;
    if (!due || !disabled || !deleted) throw new Error('Fixture promo tidak lengkap');
    const created = await findPromo(due);
    expect(created).not.toBeNull();
    expect(await upsertPromoNotifications(created!)).toBe(0);
    await announceScheduledPromos(database);
    expect((await listPromoBanners()).map((p) => p.id)).not.toContain(String(due));
    expect((await listActivePromos(activeCustomer)).map((p) => p.id)).not.toContain(String(due));
    expect(notifyPromoBroadcast).not.toHaveBeenCalledWith(expect.objectContaining({ eventId: `promo-${due}` }));

    await db.execute('UPDATE promos SET is_active = FALSE WHERE id = ?', [disabled]);
    await deletePromoById(deleted);
    await db.query(
      'UPDATE promos SET starts_at = DATE(UTC_TIMESTAMP() + INTERVAL 7 HOUR) WHERE id IN (?)',
      [scheduledPromoIds],
    );
    await Promise.all([announceScheduledPromos(database), announceScheduledPromos(database)]);
    await vi.waitFor(() => {
      expect(notifyPromoBroadcast.mock.calls.filter(([args]) => args.eventId === `promo-${due}`)).toHaveLength(1);
    });
    for (const cancelled of [disabled, deleted]) {
      expect(notifyPromoBroadcast).not.toHaveBeenCalledWith(expect.objectContaining({ eventId: `promo-${cancelled}` }));
    }
    expect((await listPromoBanners()).map((p) => p.id)).toContain(String(due));
    expect((await listActivePromos(activeCustomer)).map((p) => p.id)).toContain(String(due));
    const dueRows = (await listNotifications(activeCustomer)).filter((n) => n.title === 'Promo baru: Terjadwal');
    expect(dueRows).toHaveLength(1);
    await markNotificationRead(activeCustomer, Number(dueRows[0]!.id));
    await announceScheduledPromos(database);
    expect((await listNotifications(activeCustomer)).find((n) => n.id === dueRows[0]!.id)?.isRead).toBe(true);
  });
});
