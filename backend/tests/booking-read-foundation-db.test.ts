import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { readQaConfig, assertQaInstance } from './helpers/qa-database.js';

test.skipIf(process.env.RUN_DB_TESTS !== '1')('booking-read: paritas layanan, kepemilikan alamat, urutan dan resolve pada QA33307', async () => {
  readQaConfig();
  const { database, closeDatabase } = await import('../src/config/database.js');
  const userIds: number[] = [];
  const addressIds: number[] = [];
  const serviceIds: number[] = [];
  const categoryIds: number[] = [];
  let qaConfirmed = false;

  try {
    await assertQaInstance(database.$client);
    qaConfirmed = true;
    const { users } = await import('../src/models/users.js');
    const { addresses } = await import('../src/models/addresses.js');
    const { services } = await import('../src/models/services.js');
    const { serviceCategories } = await import('../src/models/service-categories.js');
    const api = await import('../src/services/booking-read.service.js');
    const { BookingReadRepository } = await import('../src/repositories/booking-read.repository.js');
    const repository = new BookingReadRepository(database);
    const unique = randomUUID();

    for (const suffix of ['owner', 'other', 'empty']) {
      const [row] = await database.insert(users).values({
        name: `Booking QA ${suffix}`, email: `booking-${unique}-${suffix}@example.invalid`,
        passwordHash: randomUUID(), role: 'customer', isActive: suffix !== 'owner',
      }).$returningId();
      assert.ok(row);
      userIds.push(row.id);
    }
    const [owner, other, empty] = userIds;
    assert.ok(owner && other && empty);
    const [category] = await database.insert(serviceCategories).values({
      name: `booking-${unique}`, resource: 'services',
    }).$returningId();
    assert.ok(category);
    categoryIds.push(category.id);
    for (const active of [true, false]) {
      const [row] = await database.insert(services).values({
        categoryId: category.id, name: `Booking ${active}`, slug: `booking-${unique}-${active}`,
        price: '12345.67', durationMinutes: 60, isActive: active,
      }).$returningId();
      assert.ok(row);
      serviceIds.push(row.id);
    }
    const [active, inactive] = serviceIds;
    assert.ok(active && inactive);
    for (const [userId, label, isPrimary] of [
      [owner, 'fallback-first', false], [owner, 'primary-first', true],
      [owner, 'primary-second', true], [other, 'other-first', false],
      [other, 'other-second', false],
    ] as const) {
      const [row] = await database.insert(addresses).values({
        userId, label, isPrimary, recipientName: 'Booking QA',
        recipientPhone: '0000000000', streetAddress: 'Alamat fixture QA',
      }).$returningId();
      assert.ok(row);
      addressIds.push(row.id);
    }
    const [fallback, primary, secondPrimary, otherAddress] = addressIds;
    assert.ok(fallback && primary && secondPrimary && otherAddress);

    assert.equal(await api.isServiceActive(active), true);
    assert.equal(await api.isServiceActive(inactive), false);
    assert.equal(await api.isServiceActive(0), false);
    assert.deepEqual(await api.findBookableService(active), {
      id: active, name: 'Booking true', price: 12345.67, active: true,
    });
    assert.deepEqual(await api.findBookableService(inactive), {
      id: inactive, name: 'Booking false', price: 12345.67, active: false,
    });
    assert.equal(await api.findBookableService(0), null);
    assert.deepEqual(await api.findOwnedAddress(owner, fallback), { id: fallback, label: 'fallback-first' });
    assert.equal(await api.findOwnedAddress(owner, otherAddress), null);
    assert.equal(await api.findOwnedAddress(owner, 0), null);
    assert.equal(await api.findPrimaryAddressId(owner), primary);
    assert.equal(await api.findPrimaryAddressId(other), otherAddress);
    assert.equal(await api.findPrimaryAddressId(empty), null);
    for (const ref of [String(active), `  ${active}  `, `booking-${unique}-true`, `  booking-${unique}-true  `]) {
      assert.equal(await api.resolveBookableServiceId(ref), active);
    }
    for (const ref of [String(inactive), `booking-${unique}-false`, '', '   ', '0', '-1', '1.5', `missing-${unique}`]) {
      assert.equal(await api.resolveBookableServiceId(ref), null);
    }
    assert.equal(await repository.findActiveServiceIdById(active), active);
    assert.equal(await repository.findActiveServiceIdBySlug(`booking-${unique}-false`), null);
    await database.delete(addresses).where(eq(addresses.id, primary));
    assert.equal(await api.findPrimaryAddressId(owner), secondPrimary);
    await database.delete(addresses).where(eq(addresses.id, secondPrimary));
    assert.equal(await api.findPrimaryAddressId(owner), fallback);
  } finally {
    try {
      if (qaConfirmed) {
        const { addresses } = await import('../src/models/addresses.js');
        const { services } = await import('../src/models/services.js');
        const { serviceCategories } = await import('../src/models/service-categories.js');
        const { users } = await import('../src/models/users.js');
        if (addressIds.length) await database.delete(addresses).where(inArray(addresses.id, addressIds));
        if (serviceIds.length) await database.delete(services).where(inArray(services.id, serviceIds));
        if (categoryIds.length) await database.delete(serviceCategories).where(inArray(serviceCategories.id, categoryIds));
        if (userIds.length) await database.delete(users).where(inArray(users.id, userIds));
      }
    } finally {
      await closeDatabase();
    }
  }
}, 30_000);
