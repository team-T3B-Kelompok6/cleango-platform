import type { Order, RecordData } from '@/types';
import { displayId } from '@/lib/display';
import { rupiah } from '@/lib/resources';
import { bookingStart, workTimeRange } from '@/lib/order-flow';
import { StatusBadge } from '@/components/ui';
import {
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
} from '../data/orderConstants';

type BookingRecord = RecordData & {
  staff?: string | string[];
  address?: unknown;
  notes?: unknown;
  price?: unknown;
  totalPrice?: unknown;
  platformFee?: unknown;
  promoCode?: unknown;
  promoId?: unknown;
  date?: unknown;
  time?: unknown;
  service?: unknown;
  customer?: unknown;
  status?: unknown;
};

function dateText(value: unknown) {
  if (!value) return '';
  const raw = String(value);
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'medium',
    timeZone: 'Asia/Jakarta',
  }).format(parsed);
}

function promoCodeLabel(record: BookingRecord) {
  const code =
    typeof record.promoCode === 'string' ? record.promoCode.trim() : '';
  if (code) return code;
  const hasPromoId =
    record.promoId !== undefined &&
    record.promoId !== null &&
    record.promoId !== '';
  if (hasPromoId || (Number(record.discountAmount) || 0) > 0) {
    return 'Kode lama tidak tersimpan';
  }
  return 'Tidak memakai promo';
}

function bookedAt(record: BookingRecord) {
  const value = record.createdAt ?? record.created_at;
  const timestamp = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(timestamp)) return 'Belum tercatat';
  return (
    new Intl.DateTimeFormat('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Jakarta',
    }).format(timestamp) + ' WIB'
  );
}

/** Rincian pesanan/jadwal di dalam dialog maupun halaman detail. */
export function BookingPreview({
  resource,
  record,
}: {
  resource: 'orders' | 'schedules';
  record: BookingRecord;
}) {
  const schedule = resource === 'schedules';
  const values: [string, string][] = schedule
    ? [
        ['Petugas', String(record.staff || 'Belum ditugaskan')],
        ['Tanggal', dateText(record.date)],
        ['Jam shift', String(record.time)],
        ['Status jadwal', String(record.status)],
      ]
    : [
        ['Pelanggan', String(record.customer)],
        ['Layanan', String(record.service)],
        ['Tanggal', dateText(record.date)],
        ['Jadwal layanan', bookingStart(record as Order)],
        ['Dipesan pada', bookedAt(record)],
        ...(record.status === 'Selesai'
          ? [
              [
                'Jam pengerjaan',
                workTimeRange(record as Order) ||
                  'Waktu mulai–selesai belum tercatat',
              ] as [string, string],
            ]
          : []),
        [
          'Petugas',
          ((record as Order).staff ?? []).join(' & ') || 'Belum ditugaskan',
        ],
        ['Harga layanan', rupiah(Number(record.servicePrice ?? record.price))],
        ...(record.platformFee !== undefined && record.platformFee !== null
          ? [
              ['Biaya platform', rupiah(Number(record.platformFee))] as [
                string,
                string,
              ],
            ]
          : []),
        ['Kode promo', promoCodeLabel(record)],
        [
          'Potongan promo',
          (Number(record.discountAmount) > 0 ? '−' : '') +
            rupiah(Number(record.discountAmount) || 0),
        ],
        ['Total biaya', rupiah(Number(record.price ?? record.totalPrice))],
        [
          'Metode pembayaran',
          PAYMENT_METHOD_LABELS[String(record.paymentMethod)] ??
            'Belum tercatat',
        ],
        [
          'Status pembayaran',
          PAYMENT_STATUS_LABELS[String(record.paymentStatus)] ??
            'Belum tercatat',
        ],
        ...(record.paidAt
          ? [
              ['Waktu pembayaran', dateTimeText(record.paidAt)] as [
                string,
                string,
              ],
            ]
          : []),
      ];

  return (
    <>
      <div className="mb-8 flex items-center justify-between">
        <strong className="text-xl font-bold text-ink">
          #{displayId(String(record.id))}
        </strong>
        <StatusBadge status={String(record.status)} />
      </div>
      <dl className="m-0 block">
        {values.map(([label, value]) => (
          <div
            key={label}
            className="grid grid-cols-[170px_1fr] gap-20 border-b border-line-faint py-15 max-sm:grid-cols-1 max-sm:gap-6"
          >
            <dt className="text-base text-ink-meta">{label}</dt>
            <dd className="m-0 text-md font-medium break-words text-ink">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {!schedule && (
        <>
          <section className="flex flex-col gap-8">
            <h3 className="font-display text-md leading-[1.5] font-bold text-ink">
              Alamat pengerjaan
            </h3>
            <p className="text-base leading-[1.7] text-ink-muted break-words">
              {String(record.address || 'Belum tersedia')}
            </p>
          </section>
          <section className="flex flex-col gap-8">
            <h3 className="font-display text-md leading-[1.5] font-bold text-ink">
              Catatan pelanggan
            </h3>
            <p className="text-base leading-[1.7] whitespace-pre-line text-ink-muted break-words">
              {typeof record.notes === 'string' && record.notes.trim()
                ? record.notes
                : 'Tidak ada catatan pelanggan untuk pesanan ini.'}
            </p>
          </section>
        </>
      )}
    </>
  );
}

function dateTimeText(value: unknown) {
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return 'Belum tercatat';
  return (
    new Intl.DateTimeFormat('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Jakarta',
    }).format(date) + ' WIB'
  );
}
