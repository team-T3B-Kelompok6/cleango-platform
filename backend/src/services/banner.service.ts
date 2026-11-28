import {
  deleteBannerById as deleteRepo,
  findBanner as findRepo,
  insertBanner as insertRepo,
  listBanners as listRepo,
  updateBannerById as updateRepo,
} from '../repositories/banner.repository.js';
import type { Banner } from '../types/banner.js';

export async function listBanners(): Promise<Banner[]> {
  return listRepo();
}

export async function findBanner(id: number): Promise<Banner | null> {
  return findRepo(id);
}

// Readback tanpa transaksi baru, sesuai kontrak lama.
export async function insertBanner(imageUrl: string): Promise<Banner> {
  const id = await insertRepo(imageUrl);
  const banner = await findRepo(id);
  if (!banner) throw new Error('Banner gagal dibaca setelah dibuat');
  return banner;
}

export async function updateBannerById(
  id: number,
  imageUrl: string,
): Promise<Banner | null> {
  const found = await updateRepo(id, imageUrl);
  if (!found) return null;
  return findRepo(id);
}

export async function deleteBannerById(id: number): Promise<boolean> {
  return deleteRepo(id);
}
