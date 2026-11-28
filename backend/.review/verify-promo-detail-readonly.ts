import 'dotenv/config';
import { and, eq } from 'drizzle-orm';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { database, closeDatabase } from '../src/config/database.js';
import { createPromoRepository } from '../src/repositories/promo.repository.js';
import { createOrderResultRepository } from '../src/repositories/order-result.repository.js';
import { orderResultService } from '../src/services/order-result.service.js';
import { getOrderWorkResultPhoto } from '../src/modules/order/order-result.controller.js';
import { bookings } from '../src/models/bookings.js';
import { payments } from '../src/models/payments.js';
import { promoUsages } from '../src/models/promo-usages.js';
import { cleanerAssignments } from '../src/models/cleaner-assignments.js';

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
try {
  const promos = createPromoRepository(database);
  const rows = await promos.listPromos();
  const references = await database.select({
    id: bookings.id, promoId: bookings.promoId, status: bookings.status,
    method: payments.method, paymentStatus: payments.status,
    assignment: cleanerAssignments.id, usage: promoUsages.status,
  }).from(bookings)
    .leftJoin(payments, eq(payments.bookingId, bookings.id))
    .leftJoin(cleanerAssignments, eq(cleanerAssignments.bookingId, bookings.id))
    .leftJoin(promoUsages, and(eq(promoUsages.bookingId, bookings.id), eq(promoUsages.promoId, bookings.promoId)));
  const expected = new Map<number, Set<number>>();
  for (const row of references) {
    if (!row.promoId || ['cancelled', 'rescheduled'].includes(row.status) || !row.usage || !['reserved', 'redeemed'].includes(row.usage)) continue;
    if (!(row.method === 'cash' ? row.assignment !== null : row.method !== null && row.paymentStatus === 'paid')) continue;
    const values = expected.get(row.promoId) ?? new Set<number>();
    values.add(row.id); expected.set(row.promoId, values);
  }
  for (const row of rows) {
    const count = Number(row.nonCashPaidUsageCount) + Number(row.cashAssignedUsageCount);
    if (count !== (expected.get(row.id)?.size ?? 0)) throw Error('Promo consumption mismatch');
    if (!(await promos.findById(row.id)) || !(await promos.findByCode(row.code))) throw Error('Promo lookup mismatch');
  }
  await promos.listActivePromos(0);
  const orders = await database.select({ id: bookings.id }).from(bookings).where(eq(bookings.status, 'completed'));
  const repository = createOrderResultRepository(database);
  let reports = 0, photos = 0;
  for (const order of orders) {
    const result = await orderResultService.getWorkResult(order.id);
    if (/linkToken|storagePath|linkExpiresAt/.test(JSON.stringify(result))) throw Error('Private result metadata exposed');
    reports += result.items.length;
    for (const item of result.items) for (const photo of item.photos) {
      const record = await repository.findPhoto(order.id, photo.id);
      if (!record || await repository.findPhoto(0, photo.id)) throw Error('Photo relationship mismatch');
      const original = await readFile(record.storagePath);
      let sent: Buffer | undefined, failure: unknown, status = 0;
      const headers: Record<string, string> = {};
      const response = {
        set(name: string, value: string) { headers[name] = value; return this; },
        status(value: number) { status = value; return this; },
        send(bytes: Buffer) { sent = bytes; return this; },
      };
      await getOrderWorkResultPhoto({ params: { id: String(order.id), photoId: photo.id } } as unknown as Request,
        response as unknown as Response, error => { failure = error; });
      if (failure || status !== 200 || !sent || sha(sent) !== sha(original) || headers['Cache-Control'] !== 'private, no-store') throw Error('Photo bytes mismatch');
      photos++;
    }
  }
  const proof = { success: true, promoRows: rows.length, promoConsumedCountsMatchIndependentRead: true, promoLookupAndActiveQueries: true, completedOrders: orders.length, workItems: reports, photosMatchedOriginalBytes: photos, wrongOrderPhotoRejected: true, privateDtoChecked: true, dataChanged: false, accountsChanged: false, realOtpPushPaymentCalls: false, scope: 'Real local SELECT queries and photo controller bytes; authorization HTTP routes tested separately with synthetic fixtures' };
  await writeFile('C:/Users/StarNezz/Documents/Codex/2026-10-10/apa/tasks/cleango-promo-detail-20261125/local-readonly-proof.json', JSON.stringify(proof, null, 2));
  console.log(JSON.stringify(proof));
} finally { await closeDatabase(); }
