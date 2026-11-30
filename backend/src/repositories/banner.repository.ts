import { asc, eq } from 'drizzle-orm';
import { database } from '../config/database.js';
import { banners } from '../models/banners.js';
import type { Banner } from '../types/banner.js';

// Proyeksi publik hanya dua kolom; created_at dipakai untuk urutan list.
const BANNER_COLUMNS = {
  id: banners.id,
  imageUrl: banners.imageUrl,
} as const;

type BannerRow = {
  id: number;
  imageUrl: string;
};

function mapBanner(row: BannerRow): Banner {
  return { id: String(row.id), imageUrl: row.imageUrl };
}

export async function listBanners(): Promise<Banner[]> {
  const rows = await database
    .select(BANNER_COLUMNS)
    .from(banners)
    .orderBy(asc(banners.createdAt));
  return rows.map(mapBanner);
}

export async function findBanner(id: number): Promise<Banner | null> {
  const rows = await database
    .select(BANNER_COLUMNS)
    .from(banners)
    .where(eq(banners.id, id))
    .limit(1);
  return rows[0] ? mapBanner(rows[0]) : null;
}

export async function insertBanner(imageUrl: string): Promise<number> {
  const [result] = await database.insert(banners).values({ imageUrl });
  return Number(result.insertId);
}

// mysql2 memakai FOUND_ROWS: update dengan URL sama tetap affectedRows > 0.
export async function updateBannerById(
  id: number,
  imageUrl: string,
): Promise<boolean> {
  const [result] = await database
    .update(banners)
    .set({ imageUrl })
    .where(eq(banners.id, id));
  return result.affectedRows > 0;
}

export async function deleteBannerById(id: number): Promise<boolean> {
  const [result] = await database.delete(banners).where(eq(banners.id, id));
  return result.affectedRows > 0;
}
