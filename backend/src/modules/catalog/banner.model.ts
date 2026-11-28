import type { Banner } from '../../types/banner.js';

export type { Banner } from '../../types/banner.js';

type BannerService = typeof import('../../services/banner.service.js');

export async function listBanners(): Promise<Banner[]> {
  const service: BannerService = await import('../../services/banner.service.js');
  return service.listBanners();
}

export async function findBanner(id: number): Promise<Banner | null> {
  const service: BannerService = await import('../../services/banner.service.js');
  return service.findBanner(id);
}

export async function insertBanner(imageUrl: string): Promise<Banner> {
  const service: BannerService = await import('../../services/banner.service.js');
  return service.insertBanner(imageUrl);
}

export async function updateBannerById(
  id: number,
  imageUrl: string,
): Promise<Banner | null> {
  const service: BannerService = await import('../../services/banner.service.js');
  return service.updateBannerById(id, imageUrl);
}

export async function deleteBannerById(id: number): Promise<boolean> {
  const service: BannerService = await import('../../services/banner.service.js');
  return service.deleteBannerById(id);
}
