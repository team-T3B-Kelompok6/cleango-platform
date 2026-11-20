import type { RecordData } from '@/types';

export type FeatureDraft = { key: number; value: string };

/** Validasi foto layanan (JPG/PNG, maks. 2 MB). */
export function validateServiceImage(file: File) {
  if (
    !['image/jpeg', 'image/png'].includes(file.type) ||
    file.size > 2 * 1024 * 1024
  )
    return 'Gunakan JPG atau PNG, maksimal 2 MB.';
  return '';
}

/** Nilai awal form layanan. */
export function serviceFormValues(
  initial: Partial<RecordData>,
  categories: string[],
) {
  return {
    name: String(initial.name ?? ''),
    category: String(initial.category ?? categories[0] ?? ''),
    duration: String(initial.duration ?? ''),
    description: String(initial.description ?? ''),
    price: String(initial.price ?? ''),
    active: initial.active !== false,
    features: featureDrafts(initial.features),
  };
}

/** Daftar fasilitas untuk diedit. */
function featureDrafts(value: unknown): FeatureDraft[] {
  return (Array.isArray(value) ? value : []).map((feature, key) => ({
    key,
    value: String(feature),
  }));
}

/** Gabungkan fasilitas menjadi payload FormData. */
export function composeFeaturePayload(features: FeatureDraft[]) {
  return features
    .map((feature) => feature.value.trim())
    .filter(Boolean)
    .join('\n');
}

/** Jumlah fasilitas yang benar-benar terisi. */
export function filledFeatureCount(features: FeatureDraft[]) {
  return features.filter((feature) => feature.value.trim()).length;
}

/** Buang titik/koma pemisah ribuan; hanya menyisakan digit. */
export function normalizeRupiah(value: string) {
  return value.replace(/[^\d]/g, '').replace(/^0+(?=\d)/, '');
}

/** Tampilkan digit sebagai rupiah berpemisah titik (1000 → 1.000). */
export function formatRupiah(value: string) {
  const digits = normalizeRupiah(value);
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}
