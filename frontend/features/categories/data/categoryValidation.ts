/** Validasi ikon kategori (JPG/PNG/WebP, maks. 2 MB). */
export function validateCategoryIcon(file: File) {
  if (
    !file.size ||
    file.size > 2 * 1024 * 1024 ||
    !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
  )
    return 'Gunakan JPG, PNG, atau WebP, maksimal 2 MB.';
  return '';
}

/** Teks bantuan di bawah form kategori. */
export function categoryFormHelp({
  serviceCount,
  resource,
  editing,
}: {
  serviceCount: number;
  resource: 'services' | 'faqs';
  editing: boolean;
}) {
  const noun = resource === 'services' ? 'layanan' : 'FAQ';
  if (editing)
    return `${serviceCount} ${noun} dalam kategori ini. Perubahan nama berlaku untuk ${noun} di dalamnya.`;
  return `Kategori baru akan tersedia pada filter dan form ${noun}.`;
}

/** Pesan konfirmasi hapus kategori. */
export function categoryDeleteMessage({
  name,
  serviceCount,
  resource,
}: {
  name: string;
  serviceCount: number;
  resource: 'services' | 'faqs';
}) {
  const noun = resource === 'services' ? 'layanan' : 'FAQ';
  const usage = serviceCount
    ? `${serviceCount} ${noun} masih menggunakan kategori ini. ${
        resource === 'services'
          ? 'Pindahkan layanan terlebih dahulu, atau hapus seluruh layanannya bersama kategori.'
          : 'Pindahkan FAQ ke kategori lain terlebih dahulu.'
      }`
    : `Kategori ini belum digunakan oleh ${noun}.`;
  return `Hapus kategori “${name}”? ${usage} Penghapusan tidak dapat dibatalkan.`;
}

/** Label tombol hapus sesuai pilihan menghapus layanan. */
export function categoryDeleteLabel(deleteServices: boolean) {
  return deleteServices ? 'Hapus kategori & layanan' : 'Hapus kategori';
}
