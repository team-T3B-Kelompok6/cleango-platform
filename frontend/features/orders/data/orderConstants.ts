export const ORDER_COPY = {
  unassigned: 'Belum Ditugaskan',
  staffPrefix: 'Petugas:',
  assign: 'Tugaskan Petugas',
  monitor: 'Pantau Petugas',
  change: 'Ubah',
} as const;

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: 'Tunai',
  qris: 'QRIS',
  dana: 'DANA',
  gopay: 'GoPay',
};

export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  paid: 'Lunas',
  pending: 'Menunggu pembayaran',
  failed: 'Gagal',
  expired: 'Kedaluwarsa',
  refunded: 'Dikembalikan',
};
