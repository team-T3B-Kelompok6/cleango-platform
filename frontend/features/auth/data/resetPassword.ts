export const RESET_COPY = {
  title: 'Atur ulang kata sandi',
  description: 'Buat kata sandi baru untuk akun CleanGo Anda.',
  password: 'Kata sandi baru',
  confirm: 'Konfirmasi kata sandi baru',
  submit: 'Simpan kata sandi',
  pending: 'Menyimpan…',
  loading: 'Memeriksa tautan…',
  invalid:
    'Tautan pemulihan tidak valid atau sudah kedaluwarsa. Minta tautan baru melalui aplikasi CleanGo.',
  unavailable: 'Pemulihan belum dapat diproses. Silakan coba lagi.',
  rateLimited:
    'Terlalu banyak permintaan pemulihan. Tunggu beberapa menit lalu coba lagi.',
  success: 'Kata sandi berhasil diubah',
  returnToApp:
    'Kembali ke aplikasi CleanGo dan masuk menggunakan kata sandi baru Anda.',
  length: 'Kata sandi harus terdiri dari 8–32 karakter.',
  mismatch: 'Konfirmasi kata sandi tidak sama.',
  show: 'Tampilkan kata sandi',
  hide: 'Sembunyikan kata sandi',
  helper: 'Gunakan 8–32 karakter. Jangan bagikan tautan pemulihan ini.',
} as const;

export function tokenFromHash(hash: string): string | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const values = params.getAll('token');
  return values.length === 1 && /^[A-Za-z0-9_-]{43}$/.test(values[0])
    ? values[0]
    : null;
}

export function validateResetPassword(
  token: unknown,
  password: unknown,
  confirm: unknown,
): string | null {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token))
    return RESET_COPY.invalid;
  if (
    typeof password !== 'string' ||
    password.length < 8 ||
    password.length > 32
  )
    return RESET_COPY.length;
  if (confirm !== password) return RESET_COPY.mismatch;
  return null;
}
