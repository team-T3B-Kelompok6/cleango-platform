import type { LoginField } from './authTypes';

/** Urutan field menentukan urutan render form login. */
export const LOGIN_FIELDS: readonly LoginField[] = [
  {
    name: 'username',
    label: 'Email atau username',
    placeholder: 'admin@cleango.id',
    autoComplete: 'username',
    icon: 'mail',
  },
  {
    name: 'password',
    label: 'Kata sandi',
    placeholder: 'Masukkan kata sandi',
    autoComplete: 'current-password',
    icon: 'lock',
  },
];

export const LOGIN_COPY = {
  title: 'Masuk ke Akun Admin',
  description: 'Masuk untuk mengelola pesanan dan layanan CleanGo.',
  submit: 'Masuk Sekarang',
  pending: 'Memeriksa akun…',
  remember: 'Ingat saya',
  showPassword: 'Tampilkan kata sandi',
  hidePassword: 'Sembunyikan kata sandi',
  noScript: 'Aktifkan JavaScript untuk masuk ke dashboard admin.',
  help: {
    trigger: 'Butuh Bantuan?',
    title: 'Bantuan masuk',
    steps: [
      'Buka halaman Masuk Admin CleanGo.',
      'Masukkan email akun admin dan kata sandi yang diberikan pengelola.',
      'Tekan Masuk untuk membuka dashboard.',
    ],
    phone: '082140636747',
    whatsappUrl: 'https://wa.me/6282140636747',
    email: 'ahmadbintang812@gmail.com',
    logout: 'Hapus sesi dan masuk ulang',
  },
} as const;
