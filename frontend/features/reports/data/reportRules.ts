import type { Order } from '@/types';

export const REPORT_TABS = [
  'Ringkasan Bulanan',
  'Laporan Harian',
  'Laporan Per Pelanggan',
  'Laporan Performa Kru',
] as const;

export type ReportTab = (typeof REPORT_TABS)[number];

export type ReportGroup = { name: string; count: number; amount: number };

export type PaymentEntry = { name: string; count: number; percent: number };

export type ReportRange = { from: string; to: string };

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Bulan laporan `YYYY-MM` yang valid, atau '' bila kosong/salah. */
export function parseReportMonth(value: unknown) {
  return typeof value === 'string' && MONTH_PATTERN.test(value) ? value : '';
}

function validReportDate(value: string) {
  const parsed = new Date(value + 'T00:00:00Z');
  return (
    DATE_PATTERN.test(value) &&
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

/** Kunci tanggal WIB `YYYY-MM-DD` dari sebuah waktu. */
function wibDateKey(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const value = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

/** Tanggal WIB hari ini, atau bergeser [offsetDays]. */
function wibDay(offsetDays = 0) {
  const today = wibDateKey(new Date());
  const date = new Date(today + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

/**
 * Rentang laporan dari–sampai. Default 7 hari terakhir (termasuk hari ini).
 * `all=1` berarti tanpa batas tanggal.
 */
export function reportRange(search: {
  from?: unknown;
  to?: unknown;
  all?: unknown;
}): ReportRange | null {
  // Tanpa filter tanggal sama sekali, tampilkan semua periode. Rentang 7 hari
  // hanya dipakai bila pengguna mengisi salah satu tanggal.
  const toRaw = typeof search.to === 'string' ? search.to : '';
  const fromRaw = typeof search.from === 'string' ? search.from : '';
  if (search.all === '1' || (!toRaw && !fromRaw)) return null;
  const today = wibDay(0);
  let to = validReportDate(toRaw) ? toRaw : today;
  let from = validReportDate(fromRaw) ? fromRaw : wibDay(-6);
  if (from > to) [from, to] = [to, from];
  return { from, to };
}

/** Label rentang untuk tombol periode, mis. "14–20 Nov 2026". */
export function reportRangeLabel(range: ReportRange | null) {
  if (!range) return 'Semua Periode';
  const label = (value: string) =>
    new Date(value + 'T00:00:00+07:00').toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Jakarta',
    });
  return label(range.from) + ' – ' + label(range.to);
}

/** Tab laporan aktif; kembali ke tab pertama bila tidak dikenal. */
export function reportTab(value: unknown): ReportTab {
  return typeof value === 'string' &&
    (REPORT_TABS as readonly string[]).includes(value)
    ? (value as ReportTab)
    : REPORT_TABS[0];
}

/** Waktu selesai aktual dari `completedAt`/`completed_at`, atau null. */
function completedTimestamp(order: Order) {
  for (const value of [order.completedAt, order.completed_at]) {
    if (typeof value !== 'string' || !value.trim()) continue;
    const time = Date.parse(value);
    if (Number.isFinite(time)) return time;
  }
  return null;
}

export type ReportCompletionDate = {
  /** Tanggal WIB `YYYY-MM-DD`; '' bila jadwal pun tidak valid. */
  date: string;
  /** false berarti memakai tanggal jadwal karena waktu selesai belum tercatat. */
  fromActual: boolean;
};

/**
 * Tanggal pelaporan penyelesaian. `completedAt`/`completed_at` valid dipakai
 * dulu; baris lama tanpa keduanya jatuh kembali ke tanggal jadwal dengan
 * penanda `fromActual:false`. `order.date` tidak pernah diubah.
 */
export function reportCompletionDate(order: Order): ReportCompletionDate {
  const completed = completedTimestamp(order);
  if (completed !== null)
    return { date: wibDateKey(new Date(completed)), fromActual: true };
  return {
    date: DATE_PATTERN.test(String(order.date)) ? String(order.date) : '',
    fromActual: false,
  };
}

/** Pesanan selesai pada periode/bulan dan rentang tanggal terpilih. */
export function completedOrders(
  orders: Order[],
  month: string,
  range: ReportRange | null = null,
) {
  return orders.filter((order) => {
    if (order.status !== 'Selesai') return false;
    const { date } = reportCompletionDate(order);
    return (
      (!month || date.startsWith(month)) &&
      (!range || (date >= range.from && date <= range.to))
    );
  });
}

/** Angka utama halaman laporan. */
export function reportSummary(orders: Order[]) {
  return {
    total: orders.reduce((sum, order) => sum + order.price, 0),
    customers: new Set(orders.map((order) => order.customer)).size,
    count: orders.length,
  };
}

/**
 * Total per minggu dalam bulan. Tanggal 29–31 masuk minggu keempat karena
 * laporan hanya menampilkan empat kolom minggu.
 */
export function weeklyTotals(orders: Order[]) {
  const weeks = [0, 0, 0, 0];
  for (const order of orders) {
    const { date } = reportCompletionDate(order);
    const day = Number(date.slice(-2));
    if (!date || !Number.isFinite(day) || day < 1) continue;
    weeks[Math.min(3, Math.floor((day - 1) / 7))] += order.price;
  }
  return weeks;
}

/** Tinggi bar chart dalam persen (minimal 2% agar tetap terlihat). */
export function barHeight(weeks: number[], value: number) {
  return Math.max(2, Math.round((value / Math.max(1, ...weeks)) * 90)) + '%';
}

/** Sebaran metode pembayaran beserta persentasenya. */
export function paymentBreakdown(orders: Order[]) {
  const counts = new Map<string, number>();
  for (const order of orders) {
    if (!order.paymentMethod) continue;
    counts.set(order.paymentMethod, (counts.get(order.paymentMethod) ?? 0) + 1);
  }
  const base = Math.max(1, orders.length);
  return {
    total: orders.length,
    entries: Array.from(counts, ([name, count]): PaymentEntry => ({
      name,
      count,
      percent: Math.round((count / base) * 100),
    })),
    missing: orders.filter((order) => !order.paymentMethod).length,
  };
}

/** Grouping tab harian/pelanggan/kru; satu order bisa dihitung untuk >1 kru. */
export function groupReport(orders: Order[], tab: ReportTab): ReportGroup[] {
  if (tab === REPORT_TABS[0]) return [];
  const grouped = new Map<string, { count: number; amount: number }>();
  for (const order of orders) {
    const keys =
      tab === REPORT_TABS[1]
        ? [reportCompletionDate(order).date]
        : tab === REPORT_TABS[2]
          ? [order.customer]
          : order.staff;
    for (const key of keys) {
      const value = grouped.get(key) ?? { count: 0, amount: 0 };
      grouped.set(key, {
        count: value.count + 1,
        amount: value.amount + order.price,
      });
    }
  }
  return Array.from(grouped, ([name, data]) => ({ name, ...data }));
}

/** Label periode pada tombol, mis. "Bulan November 2026". */
export function reportMonthLabel(month: string) {
  if (!month) return 'Semua Periode';
  return (
    'Bulan ' +
    new Date(month + '-01T00:00:00+07:00').toLocaleDateString('id-ID', {
      month: 'long',
      year: 'numeric',
      timeZone: 'Asia/Jakarta',
    })
  );
}

/** Tautan halaman laporan dengan periode dan tab yang dipertahankan. */
export function reportHref({
  month,
  tab,
  page = 1,
  range,
  all = false,
}: {
  month?: string;
  tab?: ReportTab | string;
  page?: number;
  range?: ReportRange | null;
  all?: boolean;
}) {
  const params = new URLSearchParams();
  if (all) params.set('all', '1');
  if (month) params.set('month', month);
  if (tab) params.set('tab', tab);
  if (range) {
    params.set('from', range.from);
    params.set('to', range.to);
  }
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return query ? '/laporan?' + query : '/laporan';
}

/** Tautan unduhan CSV untuk periode/rentang terpilih. */
export function reportExportHref(
  month: string,
  range: ReportRange | null = null,
  all = false,
) {
  const params = new URLSearchParams();
  if (all) params.set('all', '1');
  if (month) params.set('month', month);
  if (range) {
    params.set('from', range.from);
    params.set('to', range.to);
  }
  const query = params.toString();
  return '/laporan/export' + (query ? '?' + query : '');
}

function csvCell(value: unknown) {
  let text = String(value ?? '');
  if (/^[\s\u0000-\u001f]*[=+@-]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

/**
 * Isi CSV laporan: BOM + CRLF, aman dari formula injection. Kolom Tanggal
 * memakai `reportCompletionDate(order).date` agar periode dan hitungan cocok
 * dengan halaman laporan; kolom Tanggal Jadwal menyimpan `order.date` asli
 * (hanya label jadwal bila tanggal pelaporan bukan dari catatan selesai).
 */
export function reportCsv(orders: Order[]) {
  const rows = [
    [
      'ID',
      'Pelanggan',
      'Layanan',
      'Tanggal',
      'Tanggal Jadwal',
      'Status',
      'Harga',
    ],
    ...orders.map((order) => [
      order.id,
      order.customer,
      order.service,
      reportCompletionDate(order).date,
      order.date,
      order.status,
      order.price,
    ]),
  ];
  return '\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
}

/** Nama berkas unduhan; menyertakan periode/rentang bila ada. */
export function reportFilename(
  month: string,
  range: ReportRange | null = null,
) {
  const period = range ? `${range.from}_${range.to}` : month;
  return 'laporan-cleango' + (period ? '-' + period : '') + '.csv';
}
