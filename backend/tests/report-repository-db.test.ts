import { randomUUID } from 'node:crypto';
import { inArray, sql, type SQL } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/mysql2';
import type { RowDataPacket } from 'mysql2';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

type DatabaseModule = typeof import('../src/config/database.js');
type UsersModel = typeof import('../src/models/users.js');
type CleanersModel = typeof import('../src/models/cleaners.js');
type CategoriesModel = typeof import('../src/models/service-categories.js');
type ServicesModel = typeof import('../src/models/services.js');
type AddressesModel = typeof import('../src/models/addresses.js');
type BookingsModel = typeof import('../src/models/bookings.js');
type PaymentsModel = typeof import('../src/models/payments.js');
type ReviewsModel = typeof import('../src/models/reviews.js');
type AssignmentsModel = typeof import('../src/models/cleaner-assignments.js');
type StagesModel = typeof import('../src/models/cleaner-task-stages.js');
type AlertsModel = typeof import('../src/models/booking-risk-alerts.js');
type ReportRepositoryModule = typeof import('../src/repositories/report.repository.js');
type ReportServiceModule = typeof import('../src/services/report.service.js');
type ReportModelModule = typeof import('../src/modules/report/report.model.js');

type LegacySummaryRow = RowDataPacket & {
  revenue: number | string | null;
  paidOrders: number | string | null;
  completedOrders: number | string | null;
  activeOrders: number | string | null;
  cancelledOrders: number | string | null;
  averageRating: number | string | null;
};

const LEGACY_SUMMARY_SQL = `SELECT
  (SELECT COALESCE(SUM(p.amount), 0) FROM payments p
    WHERE p.status = 'paid' AND DATE(p.paid_at) BETWEEN ? AND ?) AS revenue,
  (SELECT COUNT(*) FROM payments p
    WHERE p.status = 'paid' AND DATE(p.paid_at) BETWEEN ? AND ?) AS paidOrders,
  (SELECT COUNT(*) FROM bookings b
    WHERE b.status = 'completed' AND DATE(b.completed_at) BETWEEN ? AND ?) AS completedOrders,
  (SELECT COUNT(*) FROM bookings b
    WHERE b.status IN ('confirmed','assigned','departed','en_route','in_progress')
      AND b.scheduled_date BETWEEN ? AND ?
       AND NOT EXISTS (
         SELECT 1 FROM payments unpaid
         WHERE unpaid.booking_id = b.id
           AND unpaid.method <> 'cash' AND unpaid.status <> 'paid'
       )) AS activeOrders,
  (SELECT COUNT(*) FROM bookings b
    WHERE b.status = 'cancelled' AND b.scheduled_date BETWEEN ? AND ?) AS cancelledOrders,
  (SELECT AVG(r.rating) FROM reviews r
    WHERE DATE(r.created_at) BETWEEN ? AND ?) AS averageRating`;

describe.skipIf(process.env.RUN_DB_TESTS !== '1')('report repository database', () => {
  let database: DatabaseModule['database'];
  let users: UsersModel['users'];
  let cleaners: CleanersModel['cleaners'];
  let categories: CategoriesModel['serviceCategories'];
  let services: ServicesModel['services'];
  let addresses: AddressesModel['addresses'];
  let bookings: BookingsModel['bookings'];
  let payments: PaymentsModel['payments'];
  let reviews: ReviewsModel['reviews'];
  let assignments: AssignmentsModel['cleanerAssignments'];
  let stages: StagesModel['cleanerTaskStages'];
  let alerts: AlertsModel['bookingRiskAlerts'];
  let closeDatabase: DatabaseModule['closeDatabase'] | undefined;
  let repository: ReturnType<ReportRepositoryModule['createReportRepository']>;
  let service: ReportServiceModule;
  let legacyModel: ReportModelModule;
  let qaVerified = false;
  const queries: string[] = [];

  const userIds: number[] = [];
  const cleanerIds: number[] = [];
  const categoryIds: number[] = [];
  const serviceIds: number[] = [];
  const addressIds: number[] = [];
  const bookingIds: number[] = [];
  const assignmentIds: number[] = [];

  beforeAll(async () => {
    // Env QA divalidasi dulu; import runtime baru dilakukan setelah lolos.
    readQaConfig();

    const databaseModule = await import('../src/config/database.js');
    const usersModule = await import('../src/models/users.js');
    const cleanersModule = await import('../src/models/cleaners.js');
    const categoriesModule = await import('../src/models/service-categories.js');
    const servicesModule = await import('../src/models/services.js');
    const addressesModule = await import('../src/models/addresses.js');
    const bookingsModule = await import('../src/models/bookings.js');
    const paymentsModule = await import('../src/models/payments.js');
    const reviewsModule = await import('../src/models/reviews.js');
    const assignmentsModule = await import('../src/models/cleaner-assignments.js');
    const stagesModule = await import('../src/models/cleaner-task-stages.js');
    const alertsModule = await import('../src/models/booking-risk-alerts.js');
    const repositoryModule = await import('../src/repositories/report.repository.js');
    const serviceModule = await import('../src/services/report.service.js');
    const modelModule = await import('../src/modules/report/report.model.js');

    database = databaseModule.database;
    users = usersModule.users;
    cleaners = cleanersModule.cleaners;
    categories = categoriesModule.serviceCategories;
    services = servicesModule.services;
    addresses = addressesModule.addresses;
    bookings = bookingsModule.bookings;
    payments = paymentsModule.payments;
    reviews = reviewsModule.reviews;
    assignments = assignmentsModule.cleanerAssignments;
    stages = stagesModule.cleanerTaskStages;
    alerts = alertsModule.bookingRiskAlerts;
    closeDatabase = databaseModule.closeDatabase;
    repository = repositoryModule.createReportRepository(drizzle({
      client: database.$client,
      logger: { logQuery(query) { queries.push(query); } },
    }));
    service = serviceModule;
    legacyModel = modelModule;

    // Satu koneksi yang sama membuktikan instance QA; cleanup baru sah setelah ini.
    await assertQaInstance(database.$client);
    qaVerified = true;
  });

  afterAll(async () => {
    try {
      if (qaVerified) {
        // Urutan FK: tahap, alert, pembayaran/ulasan, assignment, booking, lalu master.
        if (assignmentIds.length > 0) {
          await database
            .delete(stages)
            .where(inArray(stages.assignmentId, assignmentIds));
        }
        if (bookingIds.length > 0) {
          await database.delete(alerts).where(inArray(alerts.bookingId, bookingIds));
          await database.delete(payments).where(inArray(payments.bookingId, bookingIds));
          await database.delete(reviews).where(inArray(reviews.bookingId, bookingIds));
          await database.delete(assignments).where(inArray(assignments.bookingId, bookingIds));
          await database.delete(bookings).where(inArray(bookings.id, bookingIds));
        }
        if (cleanerIds.length > 0) {
          await database.delete(cleaners).where(inArray(cleaners.id, cleanerIds));
        }
        if (serviceIds.length > 0) {
          await database.delete(services).where(inArray(services.id, serviceIds));
        }
        if (categoryIds.length > 0) {
          await database.delete(categories).where(inArray(categories.id, categoryIds));
        }
        if (addressIds.length > 0) {
          await database.delete(addresses).where(inArray(addresses.id, addressIds));
        }
        if (userIds.length > 0) {
          await database.delete(users).where(inArray(users.id, userIds));
        }
      }
    } finally {
      if (closeDatabase) await closeDatabase();
    }
  });

  async function createCustomer(tag: string): Promise<number> {
    const [result] = await database.insert(users).values({
      name: `Pelanggan Laporan QA ${tag}`,
      email: `qa-report-${tag}-${randomUUID()}@example.invalid`,
      passwordHash: 'hash-qa',
    });
    const id = Number(result.insertId);
    userIds.push(id);
    return id;
  }

  async function createCleaner(tag: string): Promise<number> {
    const [result] = await database.insert(cleaners).values({
      name: `Petugas Laporan QA ${tag}`,
      phone: `08${randomUUID().replace(/\D/g, '').slice(0, 10)}`,
      area: 'Malang',
      status: 'available',
      averageRating: '0',
      isActive: true,
    });
    const id = Number(result.insertId);
    cleanerIds.push(id);
    return id;
  }

  async function createCatalog(tag: string): Promise<{ serviceId: number }> {
    const [category] = await database.insert(categories).values({
      name: `Kategori Laporan QA ${tag} ${randomUUID()}`,
      resource: 'services',
      isActive: true,
    });
    const categoryId = Number(category.insertId);
    categoryIds.push(categoryId);

    const [service] = await database.insert(services).values({
      categoryId,
      name: `Layanan Laporan QA ${tag} ${randomUUID()}`,
      slug: `qa-report-${tag}-${randomUUID()}`,
      description: 'uji',
      price: '100000',
      durationMinutes: 60,
      isActive: true,
    });
    const serviceId = Number(service.insertId);
    serviceIds.push(serviceId);

    return { serviceId };
  }

  async function createAddress(customerId: number): Promise<number> {
    const [result] = await database.insert(addresses).values({
      userId: customerId,
      label: 'Rumah QA',
      recipientName: 'Pelanggan QA',
      recipientPhone: '081200000000',
      streetAddress: 'Jl. QA No. 1',
      isPrimary: true,
    });
    const id = Number(result.insertId);
    addressIds.push(id);
    return id;
  }

  async function createBooking(input: {
    customerId: number;
    serviceId: number;
    addressId: number;
    status:
      | 'awaiting_payment'
      | 'confirmed'
      | 'assigned'
      | 'departed'
      | 'en_route'
      | 'in_progress'
      | 'completed'
      | 'cancelled'
      | 'rescheduled';
    scheduledDate: SQL;
    scheduledStartTime?: string;
    completedAt?: SQL | null;
  }): Promise<number> {
    const [result] = await database.insert(bookings).values({
      bookingCode: randomUUID().replaceAll('-', ''),
      customerId: input.customerId,
      serviceId: input.serviceId,
      addressId: input.addressId,
      scheduledDate: input.scheduledDate,
      scheduledStartTime: input.scheduledStartTime ?? '09:00:00',
      servicePrice: '100000',
      serviceDurationMinutes: 60,
      platformFee: '5000',
      discountAmount: '0',
      totalAmount: '105000',
      status: input.status,
      completedAt: input.completedAt ?? null,
    });
    const id = Number(result.insertId);
    bookingIds.push(id);
    return id;
  }

  async function addPayment(
    bookingId: number,
    method: 'qris' | 'cash',
    status: 'paid' | 'pending',
    amount: string,
    paidAt: SQL | null,
  ): Promise<void> {
    await database.insert(payments).values({
      bookingId,
      method,
      amount,
      status,
      paidAt,
    });
  }

  async function createAssignment(bookingId: number, cleanerId: number, userId: number): Promise<number> {
    const [result] = await database.insert(assignments).values({
      bookingId,
      cleanerId,
      assignedBy: userId,
      linkTokenHash: randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', ''),
      linkExpiresAt: sql`DATE_ADD(NOW(), INTERVAL 1 DAY)`,
      linkStatus: 'active',
      locationSharingStartedAt: sql`NOW()`,
    });
    const id = Number(result.insertId);
    assignmentIds.push(id);
    return id;
  }

  async function legacySummary(from: string, to: string): Promise<LegacySummaryRow> {
    const params = [from, to, from, to, from, to, from, to, from, to, from, to];
    const [rows] = await database.$client.execute<LegacySummaryRow[]>(
      LEGACY_SUMMARY_SQL,
      params,
    );
    const row = rows[0];
    if (!row) throw new Error('legacy summary kosong');
    return row;
  }

  it('summary repository sama dengan SELECT legacy dan menghormati batas tanggal', async () => {
    const customerId = await createCustomer('summary');
    const { serviceId } = await createCatalog('summary');
    const addressId = await createAddress(customerId);

    const completed = await createBooking({
      customerId,
      serviceId,
      addressId,
      status: 'completed',
      scheduledDate: sql`'2026-01-10'`,
      completedAt: sql`'2026-01-10 10:00:00'`,
    });
    await addPayment(completed, 'qris', 'paid', '105000', sql`'2026-01-10 10:00:00'`);
    await database.insert(reviews).values({
      bookingId: completed,
      customerId,
      serviceId,
      rating: 4,
      comment: 'ok',
      createdAt: sql`'2026-01-10 11:00:00'`,
    });

    await createBooking({
      customerId,
      serviceId,
      addressId,
      status: 'cancelled',
      scheduledDate: sql`'2026-01-10'`,
    });
    await createBooking({
      customerId,
      serviceId,
      addressId,
      status: 'confirmed',
      scheduledDate: sql`'2026-01-31'`,
    });
    await createBooking({
      customerId,
      serviceId,
      addressId,
      status: 'confirmed',
      scheduledDate: sql`'2026-02-01'`,
    });
    const pendingNonCash = await createBooking({
      customerId,
      serviceId,
      addressId,
      status: 'confirmed',
      scheduledDate: sql`'2026-01-20'`,
    });
    await addPayment(pendingNonCash, 'qris', 'pending', '105000', null);
    const pendingCash = await createBooking({
      customerId,
      serviceId,
      addressId,
      status: 'assigned',
      scheduledDate: sql`'2026-01-21'`,
    });
    await addPayment(pendingCash, 'cash', 'pending', '105000', null);
    const outside = await createBooking({
      customerId,
      serviceId,
      addressId,
      status: 'completed',
      scheduledDate: sql`'2026-02-01'`,
      completedAt: sql`'2026-02-01 10:00:00'`,
    });
    await addPayment(outside, 'qris', 'paid', '50000', sql`'2026-02-01 10:00:00'`);
    await database.insert(reviews).values({
      bookingId: outside,
      customerId,
      serviceId,
      rating: 2,
      comment: 'luar rentang',
      createdAt: sql`'2026-02-01 11:00:00'`,
    });

    const summary = await service.getReportSummary('2026-01-01', '2026-01-31');
    queries.length = 0;
    const logged = await repository.getSummary('2026-01-01', '2026-01-31', service.ACTIVE_BOOKING_STATUSES);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatch(/^select\s/i);
    expect((queries[0]!.match(/\(select /gi) ?? []).length).toBe(8);
    expect(Number(logged.revenue)).toBe(summary.revenue);
    const legacy = await legacySummary('2026-01-01', '2026-01-31');

    expect(summary).toEqual({
      from: '2026-01-01',
      to: '2026-01-31',
      revenue: 105000,
      paidOrders: 1,
      completedOrders: 1,
      activeOrders: 2,
      cancelledOrders: 1,
      averageRating: 4,
    });
    expect(summary.revenue).toBe(Number(legacy.revenue));
    expect(summary.paidOrders).toBe(Number(legacy.paidOrders));
    expect(summary.completedOrders).toBe(Number(legacy.completedOrders));
    expect(summary.activeOrders).toBe(Number(legacy.activeOrders));
    expect(summary.cancelledOrders).toBe(Number(legacy.cancelledOrders));
    expect(summary.averageRating).toBe(Number(legacy.averageRating));
  });

  it('batas tanggal inklusif dan rentang tanpa data mengembalikan nol serta null', async () => {
    const sameDay = await repository.getSummary('2026-01-10', '2026-01-10', service.ACTIVE_BOOKING_STATUSES);
    expect(Number(sameDay.revenue)).toBe(105000);
    expect(Number(sameDay.paidOrders)).toBe(1);
    expect(Number(sameDay.completedOrders)).toBe(1);
    expect(Number(sameDay.activeOrders)).toBe(0);
    expect(Number(sameDay.cancelledOrders)).toBe(1);
    expect(Number(sameDay.averageRating)).toBe(4);

    const empty = await service.getReportSummary('2025-01-01', '2025-01-02');
    expect(empty.revenue).toBe(0);
    expect(empty.paidOrders).toBe(0);
    expect(empty.completedOrders).toBe(0);
    expect(empty.activeOrders).toBe(0);
    expect(empty.cancelledOrders).toBe(0);
    expect(empty.averageRating).toBeNull();
    queries.length = 0;
    const emptyRecord = await repository.getSummary('2025-01-01', '2025-01-02', service.ACTIVE_BOOKING_STATUSES);
    expect(queries).toHaveLength(1);
    expect(Number(emptyRecord.revenue)).toBe(0);
    expect(Number(emptyRecord.paidOrders)).toBe(0);
    expect(Number(emptyRecord.completedOrders)).toBe(0);
    expect(Number(emptyRecord.activeOrders)).toBe(0);
    expect(Number(emptyRecord.cancelledOrders)).toBe(0);
    expect(emptyRecord.averageRating).toBeNull();
  });

  it('risk alert: late arrival, no-show, lokasi tidak aktif, sekali saja', async () => {
    const customerId = await createCustomer('risk');
    const cleanerId = await createCleaner('risk');
    const { serviceId } = await createCatalog('risk');
    const addressId = await createAddress(customerId);

    const late = await createBooking({
      customerId,
      serviceId,
      addressId,
      status: 'assigned',
      scheduledDate: sql`CURDATE()`,
      scheduledStartTime: '00:01:00',
    });
    const old = await createBooking({
      customerId,
      serviceId,
      addressId,
      status: 'assigned',
      scheduledDate: sql`DATE_SUB(CURDATE(), INTERVAL 1 DAY)`,
    });
    const working = await createBooking({
      customerId,
      serviceId,
      addressId,
      status: 'in_progress',
      scheduledDate: sql`CURDATE()`,
    });
    const assignmentId = await createAssignment(working, cleanerId, customerId);
    await database.insert(stages).values({
      assignmentId,
      startedAt: sql`NOW()`,
      latitude: '-7.9',
      longitude: '112.6',
      locationUpdatedAt: sql`DATE_SUB(NOW(), INTERVAL 30 MINUTE)`,
    });

    // Status di luar aturan dan jadwal lama tidak boleh memicu alert.
    const cancelled = await createBooking({
      customerId,
      serviceId,
      addressId,
      status: 'cancelled',
      scheduledDate: sql`DATE_SUB(CURDATE(), INTERVAL 1 DAY)`,
    });
    const awaiting = await createBooking({
      customerId,
      serviceId,
      addressId,
      status: 'awaiting_payment',
      scheduledDate: sql`DATE_SUB(CURDATE(), INTERVAL 1 DAY)`,
    });
    const done = await createBooking({
      customerId,
      serviceId,
      addressId,
      status: 'completed',
      scheduledDate: sql`DATE_SUB(CURDATE(), INTERVAL 1 DAY)`,
    });

    queries.length = 0;
    const created = await repository.detectRiskAlerts(service.RISK_DETECTION_POLICY);
    expect(created).toBeGreaterThanOrEqual(3);
    expect(queries).toHaveLength(3);
    for (const query of queries) {
      expect(query).toMatch(/^insert into `booking_risk_alerts` .*select /i);
      expect(query).toMatch(/not exists\s*\(select /i);
      expect(query).not.toMatch(/^select /i);
      expect(query).not.toMatch(/insert ignore|\bvalues\s*\(/i);
    }
    queries.length = 0;
    expect(await repository.detectRiskAlerts(service.RISK_DETECTION_POLICY)).toBe(0);
    expect(queries).toHaveLength(3);
    expect(await service.detectRiskAlerts()).toBe(0);
    expect(await service.detectRiskAlerts()).toBe(0);

    const items = (await service.listRiskAlerts()).filter((item) =>
      bookingIds.includes(Number(item.bookingId)),
    );
    const ourBookings = [late, old, working].map(String);
    const targeted = items.filter((item) => ourBookings.includes(item.bookingId));
    expect(targeted.map((item) => item.riskType).sort()).toEqual([
      'late_arrival',
      'location_inactive',
      'no_show',
    ]);
    expect(targeted.every((item) => item.status === 'open')).toBe(true);
    expect(new Set(targeted.map((item) => `${item.bookingId}:${item.riskType}`)).size).toBe(3);
    for (const item of targeted) {
      const rule = service.RISK_DETECTION_POLICY.rules.find((rule) => rule.type === item.riskType);
      expect(item.severity).toBe(rule?.severity);
      expect(item.message).toBe(rule?.message);
      expect(Number.isNaN(Date.parse(item.detectedAt))).toBe(false);
      expect(item.acknowledgedAt).toBeNull();
      expect(item.resolvedAt).toBeNull();
    }

    const excluded = [cancelled, awaiting, done].map(String);
    expect(items.filter((item) => excluded.includes(item.bookingId))).toEqual([]);
  });

  it('lifecycle acknowledge lalu resolve mempertahankan waktu dan idempotensi update', async () => {
    const customerId = await createCustomer('lifecycle');
    const { serviceId } = await createCatalog('lifecycle');
    const addressId = await createAddress(customerId);
    const bookingId = await createBooking({
      customerId,
      serviceId,
      addressId,
      status: 'assigned',
      scheduledDate: sql`DATE_SUB(CURDATE(), INTERVAL 2 DAY)`,
    });

    await service.detectRiskAlerts();
    const open = (await service.listRiskAlerts('open')).find(
      (item) => Number(item.bookingId) === bookingId,
    );
    expect(open).toBeTruthy();
    const id = Number(open!.id);

    const acknowledged = await service.updateAlertStatus(id, 'acknowledged', customerId);
    expect(acknowledged?.status).toBe('acknowledged');
    expect(acknowledged?.acknowledgedAt).not.toBeNull();
    expect(acknowledged?.resolvedAt).toBeNull();
    const acknowledgedAgain = await service.updateAlertStatus(id, 'acknowledged', customerId);
    expect(acknowledgedAgain).toEqual(acknowledged);
    expect(await repository.detectRiskAlerts(service.RISK_DETECTION_POLICY)).toBe(0);

    const resolved = await legacyModel.updateAlertStatus(id, 'resolved', customerId);
    expect(resolved?.status).toBe('resolved');
    expect(resolved?.resolvedAt).not.toBeNull();
    expect(resolved?.acknowledgedAt).toBe(acknowledged?.acknowledgedAt);
    expect(await service.updateAlertStatus(id, 'resolved', customerId)).toEqual(resolved);
    expect(await service.updateAlertStatus(999_999_999, 'resolved', customerId)).toBeNull();

    const stillOpen = (await service.listRiskAlerts('open')).find((item) => item.id === String(id));
    expect(stillOpen).toBeUndefined();
    expect(await repository.detectRiskAlerts(service.RISK_DETECTION_POLICY)).toBe(1);
    expect(await repository.detectRiskAlerts(service.RISK_DETECTION_POLICY)).toBe(0);
    const reopened = (await service.listRiskAlerts('open')).find(
      (item) => Number(item.bookingId) === bookingId,
    );
    expect(reopened).toBeTruthy();
    expect(reopened?.id).not.toBe(String(id));
  });

  it('shim report.model meneruskan hasil service yang sama', async () => {
    const viaService = await service.getReportSummary('2026-01-01', '2026-01-31');
    const viaLegacy = await legacyModel.getReportSummary('2026-01-01', '2026-01-31');
    expect(viaLegacy).toEqual(viaService);
  });
});
