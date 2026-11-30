import { database } from '../config/database.js';
import { createPromoRepository } from '../repositories/promo.repository.js';
import type {
  Promo,
  PromoBanner,
  PromoExecutor,
  PromoInput,
  PromoPatch,
  PromoScope,
  PromoWrite,
  PromoUsageFacts,
} from '../types/promo.js';
const repository = createPromoRepository(database);

function parseServiceIds(value: string | string[] | null): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value !== 'string' || !value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function consumedUsageCount(row: PromoUsageFacts): number {
  if (row.nonCashPaidUsageCount != null && row.cashAssignedUsageCount != null) {
    return Number(row.nonCashPaidUsageCount) + Number(row.cashAssignedUsageCount);
  }
  // Compatibility with legacy records; current repository reads include facts.
  return Number(row.usedCount);
}

function mapPromo(row: PromoUsageFacts): Promo {
  const usedCount = consumedUsageCount(row);
  return {
    id: String(row.id),
    name: row.name,
    code: row.code,
    discountType: row.discountType,
    discountValue: Number(row.discountValue),
    maxDiscount: row.maximumDiscount === null ? null : Number(row.maximumDiscount),
    minPurchase: Number(row.minimumOrder),
    scope: row.scope,
    serviceIds: parseServiceIds(row.serviceIds),
    startsOn: row.startsAt.toISOString().slice(0, 10),
    endsOn: row.endsAt.toISOString().slice(0, 10),
    usageLimit: row.quota === null ? null : Number(row.quota),
    perCustomerLimit: Number(row.perCustomerLimit),
    stackable: Boolean(row.stackable),
    active: Boolean(row.isActive),
    bannerUrl: row.bannerUrl ?? null,
    usedCount,
    activeUsageCount: Number(row.usedCount),
  };
}

// Nilai tanggal disimpan sebagai dinding UTC agar sama dengan literal
// `YYYY-MM-DD 00:00:00` / `23:59:59` milik source legacy.
function promoDate(value: string, time: '00:00:00' | '23:59:59'): Date {
  return new Date(`${value}T${time}Z`);
}

function serviceIdsJson(scope: PromoScope | undefined, serviceIds: string[]): string {
  return JSON.stringify(scope === 'all' ? [] : serviceIds);
}

function toWrite(input: PromoInput): PromoWrite {
  return {
    code: input.code,
    name: input.name,
    discountType: input.discountType,
    discountValue: String(input.discountValue),
    maximumDiscount: input.maxDiscount === null ? null : String(input.maxDiscount),
    minimumOrder: String(input.minPurchase),
    quota: input.usageLimit,
    startsAt: promoDate(input.startsOn, '00:00:00'),
    endsAt: promoDate(input.endsOn, '23:59:59'),
    isActive: input.active,
    scope: input.scope,
    serviceIds: serviceIdsJson(input.scope, input.serviceIds),
    perCustomerLimit: input.perCustomerLimit,
    stackable: input.stackable,
    bannerUrl: input.bannerUrl ?? null,
  };
}

// Hanya kolom yang didukung; key asing dan undefined tidak ikut ditulis.
function toPatch(input: Partial<PromoInput>): PromoPatch {
  const patch: PromoPatch = {};

  if (input.name !== undefined) patch.name = input.name;
  if (input.code !== undefined) patch.code = input.code;
  if (input.discountType !== undefined) patch.discountType = input.discountType;
  if (input.discountValue !== undefined) patch.discountValue = String(input.discountValue);
  if (input.maxDiscount !== undefined)
    patch.maximumDiscount = input.maxDiscount === null ? null : String(input.maxDiscount);
  if (input.minPurchase !== undefined) patch.minimumOrder = String(input.minPurchase);
  if (input.usageLimit !== undefined) patch.quota = input.usageLimit;
  if (input.startsOn !== undefined) patch.startsAt = promoDate(input.startsOn, '00:00:00');
  if (input.endsOn !== undefined) patch.endsAt = promoDate(input.endsOn, '23:59:59');
  if (input.active !== undefined) patch.isActive = input.active;
  if (input.scope !== undefined) patch.scope = input.scope;
  if (input.serviceIds !== undefined)
    patch.serviceIds = serviceIdsJson(input.scope, input.serviceIds);
  if (input.perCustomerLimit !== undefined)
    patch.perCustomerLimit = input.perCustomerLimit;
  if (input.stackable !== undefined) patch.stackable = input.stackable;
  if (input.bannerUrl !== undefined) patch.bannerUrl = input.bannerUrl;

  return patch;
}

export async function listPromos(): Promise<Promo[]> {
  const rows = await repository.listPromos();
  return rows.map(mapPromo);
}

// Banner pelanggan hanya aktif, banner non-null, dan dalam window waktu.
export async function listPromoBanners(): Promise<PromoBanner[]> {
  return repository.listBanners();
}

export async function listActivePromos(customerId: number): Promise<Promo[]> {
  const rows = await repository.listActivePromos(customerId);
  return rows.map(mapPromo);
}

export async function countPromoUsageByCustomer(
  promoId: number,
  customerId: number,
): Promise<number> {
  return repository.countPromoUsageByCustomer(promoId, customerId);
}

export async function findPromo(id: number, executor: PromoExecutor = database): Promise<Promo | null> {
  const row = await createPromoRepository(executor).findById(id);
  return row ? mapPromo(row) : null;
}

export async function findPromoByCode(code: string): Promise<Promo | null> {
  const row = await repository.findByCode(code);
  return row ? mapPromo(row) : null;
}

export async function insertPromo(input: PromoInput): Promise<Promo> {
  const id = await repository.insert(toWrite(input));
  const row = await repository.findById(id);
  if (!row) throw new Error('Promo gagal dibaca setelah dibuat');
  return mapPromo(row);
}

export async function updatePromoById(
  id: number,
  input: Partial<PromoInput>,
): Promise<Promo | null> {
  const existing = await repository.findById(id);
  if (!existing) return null;

  const patch = toPatch(input);
  if (Object.keys(patch).length === 0) return mapPromo(existing);

  await repository.updateFields(id, patch);
  const updated = await repository.findById(id);
  return updated ? mapPromo(updated) : null;
}

export async function deletePromoById(id: number): Promise<boolean> {
  return repository.deleteById(id);
}
