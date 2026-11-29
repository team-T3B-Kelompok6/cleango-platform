import { database } from '../config/database.js';
import { eq } from 'drizzle-orm';
import { createCatalogServiceRepository } from '../repositories/catalog-service.repository.js';
import { cleaners } from '../models/cleaners.js';
import type {
  CatalogServiceUpdateRecord,
  PublicServiceReview,
  Service,
  ServiceFilters,
  ServiceInclusion,
  ServiceInput,
  ServiceReviewStats,
  ServiceSummary,
} from '../types/catalog-service.js';

const readRepository = createCatalogServiceRepository(database);

// Slug adalah keputusan service, bukan query repository.
function slugFor(name: string): string {
  const slugBase =
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'layanan';
  return `${slugBase}-${Date.now().toString(36)}`;
}

export async function findServices(
  filters: ServiceFilters,
): Promise<Service[]> {
  return readRepository.listServices(filters);
}

export async function findServiceById(
  id: number,
  activeOnly: boolean,
): Promise<Service | null> {
  return readRepository.findService(id, activeOnly);
}

export async function findServiceInclusions(
  serviceId: number,
): Promise<ServiceInclusion[]> {
  return readRepository.findInclusions(serviceId);
}

export async function findServiceReviewStats(
  serviceId: number,
): Promise<ServiceReviewStats> {
  return readRepository.findReviewStats(serviceId);
}

export async function findServiceSummary(
  serviceIds: number[],
): Promise<ServiceSummary[]> {
  return readRepository.findSummary(serviceIds);
}

export async function listServiceReviews(
  serviceId: number,
  page: number,
  limit: number,
): Promise<PublicServiceReview[]> {
  return readRepository.listReviews(serviceId, page, limit);
}

export async function insertService(input: ServiceInput): Promise<Service> {
  const id = await readRepository.insertService({
    categoryId: input.categoryId,
    name: input.name,
    slug: slugFor(input.name),
    description: input.description,
    price: input.price,
    durationMinutes: input.durationMinutes,
    imageUrl: input.imageUrl,
    isActive: input.isActive,
  });
  const service = await readRepository.findService(id, false);
  if (!service) throw new Error('Layanan gagal dibaca setelah dibuat');
  return service;
}

export async function updateServiceById(
  id: number,
  input: Partial<ServiceInput>,
): Promise<Service | null> {
  // undefined mempertahankan nilai lama; null eksplisit tetap disimpan.
  const record: CatalogServiceUpdateRecord = {};
  if (input.categoryId !== undefined) record.categoryId = input.categoryId;
  if (input.name !== undefined) record.name = input.name;
  if (input.description !== undefined) record.description = input.description;
  if (input.price !== undefined) record.price = input.price;
  if (input.durationMinutes !== undefined)
    record.durationMinutes = input.durationMinutes;
  if (input.imageUrl !== undefined) record.imageUrl = input.imageUrl;
  if (input.isActive !== undefined) record.isActive = input.isActive;

  if (!(await readRepository.updateService(id, record))) return null;
  return readRepository.findService(id, false);
}

export async function deleteServiceById(id: number): Promise<boolean> {
  const service = await readRepository.findService(id, false);
  const serviceName = service?.name.trim();
  if (!(await readRepository.deleteService(id))) return false;
  if (serviceName) await removeSkillFromCleaners(serviceName);
  return true;
}

// Layanan hilang berarti skill bernama sama wajib hilang dari semua petugas.
async function removeSkillFromCleaners(skill: string): Promise<void> {
  const rows = await database
    .select({ id: cleaners.id, skills: cleaners.skills })
    .from(cleaners);
  for (const row of rows) {
    const skills = parseSkills(row.skills);
    if (!skills.includes(skill)) continue;
    const next = skills.filter((item) => item !== skill);
    await database
      .update(cleaners)
      .set({ skills: JSON.stringify(next) })
      .where(eq(cleaners.id, row.id));
  }
}

function parseSkills(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}
