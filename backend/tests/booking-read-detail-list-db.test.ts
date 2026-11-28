import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'vitest';
import mysql, { type ResultSetHeader, type RowDataPacket } from 'mysql2/promise';
import { addressSql } from '../src/lib/address-display.js';
import { assertQaInstance, readQaConfig } from './helpers/qa-database.js';

// Oracle independen: ekspresi SELECT legacy, tidak mengimpor builder produksi.
const legacyFields = `b.id, b.booking_code AS code,
 DATE_FORMAT(b.scheduled_date, '%Y-%m-%d') AS date,
 TIME_FORMAT(b.scheduled_start_time, '%H:%i') AS time,
 s.name AS service, s.image_url AS serviceImage, b.service_price AS servicePrice,
 COALESCE(b.service_duration_minutes, s.duration_minutes) AS serviceDurationMinutes,
 b.platform_fee AS platformFee, b.discount_amount AS discountAmount,
 b.total_amount AS totalAmount,
 pay.status AS paymentStatus, pay.method AS paymentMethod,
 (SELECT ps.checkout_url FROM payment_sessions ps
  WHERE ps.booking_id = b.id AND ps.reference_id = pay.gateway_reference
    AND ps.reference_id LIKE 'mid-%' AND ps.status = 'active'
    AND ps.session_id IS NOT NULL AND ps.amount = b.total_amount
    AND pay.status = 'pending' AND pay.method <> 'cash'
    AND b.status NOT IN ('cancelled', 'completed')
    AND NOT EXISTS (SELECT 1 FROM payment_sessions legacy
      WHERE legacy.booking_id = b.id AND legacy.reference_id NOT LIKE 'mid-%'
        AND legacy.status IN ('active', 'creating', 'unknown', 'completed'))
  ORDER BY ps.id DESC LIMIT 1) AS checkoutUrl,
 b.hold_until - INTERVAL TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), NOW()) SECOND AS holdUntil,
 (b.status IN ('confirmed', 'awaiting_payment') AND ca.id IS NULL) AS canCancel,
 COALESCE(b.customer_notes, '') AS notes,
 r.id IS NOT NULL AS hasReview, r.rating AS reviewRating, r.comment AS reviewComment,
 (b.completed_at IS NOT NULL AND b.completed_at >= DATE_SUB(NOW(), INTERVAL 1 DAY)) AS reviewEditable,
 (SELECT GROUP_CONCAT(rp.id ORDER BY rp.sort_order SEPARATOR ',')
  FROM review_photos rp WHERE rp.review_id = r.id) AS reviewPhotoIds,
 (SELECT GROUP_CONCAT(rp.photo_url ORDER BY rp.sort_order SEPARATOR ',')
  FROM review_photos rp WHERE rp.review_id = r.id) AS reviewPhotos,
 a.label AS addressLabel, a.landmark,
 COALESCE(NULLIF(a.recipient_name, ''), u.name) AS recipientName,
 COALESCE(NULLIF(a.recipient_phone, ''), u.phone) AS recipientPhone,
 cl.name AS cleanerName, CASE WHEN cl.id IS NULL THEN NULL ELSE
   (SELECT COUNT(DISTINCT completed.id) FROM bookings completed
    INNER JOIN cleaner_assignments assigned ON assigned.booking_id = completed.id
    WHERE assigned.cleaner_id = cl.id AND completed.status = 'completed')
 END AS cleanerCompletedBookings,
  ${addressSql('a')} AS address`;
const legacyJoins = `FROM bookings b
 INNER JOIN services s ON s.id = b.service_id
 INNER JOIN addresses a ON a.id = b.address_id
 INNER JOIN users u ON u.id = b.customer_id
 LEFT JOIN cleaner_assignments ca ON ca.booking_id = b.id
 LEFT JOIN cleaners cl ON cl.id = ca.cleaner_id
 LEFT JOIN payments pay ON pay.booking_id = b.id
 LEFT JOIN reviews r ON r.booking_id = b.id`;
const legacyDetail = `SELECT ${legacyFields}, p.code AS promoCode, b.status,
 (ca.id IS NULL AND (b.status = 'confirmed' OR (b.status = 'awaiting_payment'
   AND (b.hold_until IS NULL OR b.hold_until > NOW())))) AS canReschedule
 ${legacyJoins} LEFT JOIN promos p ON p.id = b.promo_id
 WHERE b.id = ? AND b.customer_id = ? LIMIT 1`;
const legacyList = `SELECT ${legacyFields}, b.status AS databaseStatus,
 UNIX_TIMESTAMP(bs.started_at) * 1000 AS startedAt,
 (b.status IN ('confirmed', 'awaiting_payment') AND ca.id IS NULL) AS canReschedule,
 a.latitude, a.longitude ${legacyJoins}
 LEFT JOIN cleaner_task_stages bs ON bs.assignment_id = ca.id
 WHERE b.customer_id = ?
 AND (b.status != 'awaiting_payment' OR b.hold_until IS NULL OR b.hold_until > NOW())
 ORDER BY b.scheduled_date DESC, b.scheduled_start_time DESC, b.id DESC`;

test.skipIf(process.env.RUN_DB_TESTS !== '1')('detail/list booking setara SELECT legacy pada fixture QA sintetis', async () => {
  const connection = await mysql.createConnection({ ...readQaConfig(), decimalNumbers: true, timezone: 'Z' });
  const { database, closeDatabase } = await import('../src/config/database.js');
  const { findCustomerBooking, listCustomerBookings } = await import('../src/services/booking-read.service.js');
  const token = randomUUID().replaceAll('-', '');
  const owned: { table: string; id: number }[] = [];
  async function insert(table: string, columns: string, values: (string | number | null)[]): Promise<number> {
    const [result] = await connection.execute<ResultSetHeader>(
      `INSERT INTO ${table} (${columns}) VALUES (${values.map(() => '?').join(',')})`, values);
    owned.push({ table, id: result.insertId });
    return result.insertId;
  }
  try {
    await assertQaInstance(connection);
    await assertQaInstance(database.$client);
    const customer = await insert('users', 'name,email,phone,password_hash,role',
      ['Nama QA', `${token}@booking.invalid`, `qa-${token.slice(0, 20)}`, 'synthetic-not-login', 'customer']);
    const category = await insert('service_categories', 'name', [`QA ${token}`]);
    const serviceImage = 'https://example.invalid/layanan-qa.jpg';
    const service = await insert('services', 'category_id,name,slug,price,duration_minutes,image_url',
      [category, 'Layanan QA', `qa-${token}`, '12345.67', 90, serviceImage]);
    const serviceNoImage = await insert('services', 'category_id,name,slug,price,duration_minutes,image_url',
      [category, 'Layanan QA Tanpa Gambar', `qa-noimg-${token}`, '12345.67', 90, null]);
    const fallback = await insert('addresses', 'user_id,label,recipient_name,recipient_phone,street_address,city,province,landmark,latitude,longitude',
      [customer, 'Fallback', '', '', ' Jalan QA, Malang, Jawa Timur ', 'Malang', 'Jawa Timur', null, '-7.1234567', '112.7654321']);
    const explicit = await insert('addresses', 'user_id,label,recipient_name,recipient_phone,street_address,city,province,landmark',
      [customer, 'Eksplisit', 'Penerima', '080000000', ' Jalan QA ', ' Malang ', ' Jawa Timur ', 'Gerbang QA']);
    const empty = await insert('addresses', 'user_id,label,recipient_name,recipient_phone,street_address,city,province',
      [customer, 'Kosong', '', '', ' ', '', '']);
    const cleaner = await insert('cleaners', 'name,phone', ['Cleaner QA', `qc-${token.slice(0, 20)}`]);
    const promo = await insert('promos', 'code,name,discount_type,discount_value,starts_at,ends_at',
      [`qa-${token}`, 'Promo QA', 'fixed', '345.79', '2020-01-01 00:00:00', '2040-01-01 00:00:00']);
    const scenarios = [
      'eligible', 'legacy-active', 'legacy-creating', 'legacy-unknown', 'legacy-completed',
      'legacy-expired', 'reference', 'amount', 'session', 'inactive', 'paid', 'cash',
      'completed', 'cancelled', 'expired-hold', 'null-hold', 'assigned', 'old-review', 'no-payment',
    ];
    const ids = new Map<string, number>();
    for (const [index, scenario] of scenarios.entries()) {
      const status = scenario === 'completed' || scenario === 'old-review' ? 'completed'
        : scenario === 'cancelled' ? 'cancelled' : scenario === 'assigned' ? 'confirmed' : 'awaiting_payment';
      const id = await insert('bookings', 'booking_code,customer_id,service_id,address_id,scheduled_date,scheduled_start_time,service_price,service_duration_minutes,platform_fee,discount_amount,total_amount,status,customer_notes',
        [`qa-${token.slice(0, 16)}-${index}`, customer, index % 4 === 3 ? serviceNoImage : service,
          index % 3 === 0 ? fallback : index % 3 === 1 ? explicit : empty,
          '2030-01-02', index % 2 === 0 ? '10:30:00' : '11:00:00', '12345.67', index % 2 === 0 ? 90 : 0,
          '1000.12', '345.79', '13000.00', status, index % 2 === 0 ? null : 'Catatan QA']);
      ids.set(scenario, id);
      if (index % 2 === 0) await connection.execute('UPDATE bookings SET promo_id = ? WHERE id = ?', [promo, id]);
      await connection.execute(`UPDATE bookings SET hold_until = ${scenario === 'null-hold' ? 'NULL'
        : scenario === 'expired-hold' ? 'DATE_SUB(NOW(), INTERVAL 1 HOUR)' : 'DATE_ADD(NOW(), INTERVAL 1 HOUR)'},
        completed_at = ${scenario === 'completed' ? 'DATE_SUB(NOW(), INTERVAL 2 DAY)'
          : scenario === 'old-review' ? 'DATE_SUB(NOW(), INTERVAL 8 DAY)' : 'NULL'} WHERE id = ?`, [id]);
      if (scenario !== 'no-payment') {
        const reference = `mid-${token}-${index}`;
        await insert('payments', 'booking_id,method,amount,status,gateway_reference',
          [id, scenario === 'cash' ? 'cash' : 'qris', '13000.00', scenario === 'paid' ? 'paid' : 'pending', reference]);
        await insert('payment_sessions', 'booking_id,reference_id,session_id,method,amount,checkout_url,status',
          [id, scenario === 'reference' ? `mid-other-${token}-${index}` : reference,
            scenario === 'session' ? null : `session-${token}-${index}`, 'qris', scenario === 'amount' ? '1.00' : '13000.00',
            `https://checkout.invalid/${index}`, scenario === 'inactive' ? 'expired' : 'active']);
        if (scenario.startsWith('legacy-')) {
          await insert('payment_sessions', 'booking_id,reference_id,session_id,method,amount,checkout_url,status',
            [id, `old-${token}-${index}`, `old-session-${token}-${index}`, 'qris', '13000.00',
              'https://legacy.invalid', scenario.slice('legacy-'.length)]);
        }
      }
      if (['completed', 'old-review', 'assigned'].includes(scenario)) {
        const assignment = await insert('cleaner_assignments', 'booking_id,cleaner_id,assigned_by,link_token_hash,assigned_at,link_expires_at',
          [id, cleaner, customer, `${token}${String(index).padStart(32, '0')}`, '2030-01-01 00:00:00', '2030-01-03 00:00:00']);
        // PK tabel stage adalah assignment_id; cleanup mendahului assignment.
        await connection.execute('INSERT INTO cleaner_task_stages (assignment_id,started_at) VALUES (?, ?)',
          [assignment, scenario === 'assigned' ? '2030-01-02 10:00:00' : null]);
      }
      if (scenario === 'completed' || scenario === 'old-review') {
        const review = await insert('reviews', 'booking_id,customer_id,service_id,cleaner_id,rating,comment',
          [id, customer, service, cleaner, 4, scenario === 'completed' ? 'Ulasan QA' : null]);
        await insert('review_photos', 'review_id,photo_url,sort_order', [review, '/synthetic/second.jpg', 2]);
        await insert('review_photos', 'review_id,photo_url,sort_order', [review, '/synthetic/first.jpg', 1]);
      }
    }
    const [expectedList] = await connection.execute<RowDataPacket[]>(legacyList, [customer]);
    const actualList = await listCustomerBookings(customer);
    assert.deepStrictEqual(actualList, expectedList.map(row => ({ ...row })), 'semua field, tipe, null, urutan daftar');
    assert.equal(actualList.some(row => row.id === ids.get('expired-hold')), false);
    for (const [scenario, id] of ids) {
      const [rows] = await connection.execute<RowDataPacket[]>(legacyDetail, [id, customer]);
      const expected = rows[0];
      assert.ok(expected);
      const actual = await findCustomerBooking(customer, id);
      assert.deepStrictEqual(actual, { ...expected, canCancel: Boolean(expected.canCancel), canReschedule: Boolean(expected.canReschedule) }, scenario);
      assert.ok(actual);
      assert.equal(actual.serviceImage, scenarios.indexOf(scenario) % 4 === 3 ? null : serviceImage, `serviceImage ${scenario}`);
      const eligible = ['eligible', 'legacy-expired', 'expired-hold', 'null-hold', 'assigned', 'old-review'].includes(scenario);
      // old-review berstatus completed: checkout tetap diblokir.
      assert.equal(actual.checkoutUrl !== null, eligible && scenario !== 'old-review', `checkout ${scenario}`);
      assert.equal(typeof actual.canCancel, 'boolean');
      assert.equal(typeof actual.canReschedule, 'boolean');
      if (scenario === 'assigned') {
        assert.equal(actual.canCancel, false);
        assert.equal(actual.canReschedule, false);
        assert.equal(Number(actual.cleanerCompletedBookings), 2);
      }
      if (scenario === 'expired-hold') {
        assert.equal(actual.canCancel, true);
        assert.equal(actual.canReschedule, false);
      }
      if (scenario === 'completed') {
        assert.equal(actual.reviewPhotos, '/synthetic/first.jpg,/synthetic/second.jpg');
        assert.equal(Number(actual.reviewEditable), 1);
        assert.equal(actual.address, 'Jalan QA, Malang, Jawa Timur');
        assert.equal(actual.recipientName, 'Nama QA');
      }
      if (scenario === 'eligible') {
        assert.equal(actual.canCancel, true);
        assert.equal(actual.canReschedule, true);
        assert.equal(actual.promoCode, `qa-${token}`);
        assert.equal(actual.recipientPhone, `qa-${token.slice(0, 20)}`);
      }
      if (scenario === 'legacy-active') {
        assert.equal(actual.recipientName, 'Penerima');
        assert.equal(actual.recipientPhone, '080000000');
        assert.equal(actual.address, 'Jalan QA, Malang, Jawa Timur');
      }
      if (scenario === 'old-review') assert.equal(Number(actual.reviewEditable), 0);
    }
    assert.equal(await findCustomerBooking(customer + 1, ids.get('eligible')!), null, 'ownership');
    assert.equal(await findCustomerBooking(customer, 0), null, 'ID tidak ditemukan');
    assert.deepStrictEqual(await listCustomerBookings(0), [], 'pelanggan tanpa booking');
  } finally {
    try {
      for (const item of owned.reverse()) {
        if (item.table === 'cleaner_assignments') {
          await connection.execute('DELETE FROM cleaner_task_stages WHERE assignment_id = ?', [item.id]);
        }
        await connection.execute(`DELETE FROM ${item.table} WHERE id = ?`, [item.id]);
      }
    } finally {
      await connection.end();
      await closeDatabase();
    }
  }
});
