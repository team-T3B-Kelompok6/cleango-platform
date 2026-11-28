// Shim legacy: seluruh export dan tanda tangan lama tetap, implementasi pindah
// ke types/repository/service.
export type {
  DiscountType,
  Promo,
  PromoBanner,
  PromoInput,
  PromoScope,
} from '../../types/promo.js';
export {
  countPromoUsageByCustomer,
  deletePromoById,
  findPromo,
  findPromoByCode,
  insertPromo,
  listActivePromos,
  listPromoBanners,
  listPromos,
  updatePromoById,
} from '../../services/promo.service.js';
