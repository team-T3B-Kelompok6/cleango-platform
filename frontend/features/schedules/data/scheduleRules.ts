import { scheduleShifts, shiftOf, resources } from '@/lib/resources';
import type { RecordData, Schedule, Staff } from '@/types';

/** Urutan shift yang ditampilkan di papan jadwal. */
const SHIFT_NAMES = ['Shift Pagi', 'Shift Siang', 'Shift Sore'] as const;

const shiftHours: Record<string, string> = Object.fromEntries(
  scheduleShifts.map((shift) => [shift.name, shift.time]),
);

export type ShiftGroup = {
  shift: string;
  hours: string;
  schedules: Schedule[];
  count: number;
  /** Kartu ajakan hanya muncul saat shift kosong atau ganjil. */
  showEmptyCard: boolean;
};

/** Tanggal hari ini menurut zona waktu Jakarta (format en-CA). */
function todayInJakarta() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
  }).format(new Date());
}

/** Rapikan baris jadwal: teks tanggal/petugas + urutan tanggal terbaru. */
export function normalizeScheduleRows<T extends RecordData>(records: T[]): T[] {
  return records
    .map((record) => ({
      ...record,
      date: String(record.date),
      staff: String(record.staff),
    }))
    .sort(
      (a, b) =>
        String(b.date).localeCompare(String(a.date)) ||
        String(a.staff).localeCompare(String(b.staff)),
    );
}

/** Kelompokkan jadwal per shift sesuai tab aktif. */
export function groupSchedulesByShift(
  shown: RecordData[],
  tab: string,
): ShiftGroup[] {
  return SHIFT_NAMES.filter((shift) => !tab || shift === tab).map((shift) => {
    const schedules = shown.filter(
      (item) => shiftOf(String(item.time)) === shift,
    ) as Schedule[];
    return {
      shift,
      hours: shiftHours[shift],
      schedules,
      count: schedules.length,
      showEmptyCard: schedules.length === 0 || schedules.length % 2 === 1,
    };
  });
}

const SCHEDULE_PAGE_SIZE = 6;

/**
 * Tampilkan hingga enam kartu jadwal per shift pada satu halaman.
 * Halaman mengikuti shift terpanjang; from/to melacak posisi gabungan.
 */
export function paginateSchedules<T extends RecordData>(
  records: T[],
  requestedPage = 1,
) {
  const groups = new Map<string, T[]>();
  for (const record of records) {
    const shift = shiftOf(String(record.time));
    const group = groups.get(shift);
    if (group) group.push(record);
    else groups.set(shift, [record]);
  }
  const pageCount = Math.max(
    1,
    ...[...groups.values()].map((group) =>
      Math.ceil(group.length / SCHEDULE_PAGE_SIZE),
    ),
  );
  const page = Math.min(Math.max(1, requestedPage), pageCount);
  const start = (page - 1) * SCHEDULE_PAGE_SIZE;
  const shown = [...groups.values()].flatMap((group) =>
    group.slice(start, start + SCHEDULE_PAGE_SIZE),
  );
  const shownBefore = [...groups.values()].reduce(
    (count, group) => count + Math.min(start, group.length),
    0,
  );
  return {
    page,
    pageCount,
    shown,
    from: records.length ? shownBefore + 1 : 0,
    to: shownBefore + shown.length,
    total: records.length,
  };
}

/** Nilai awal form tambah/ubah jadwal. */
export function scheduleFormValues({
  schedule,
  staff,
  today = todayInJakarta(),
}: {
  schedule?: Schedule;
  staff: Staff[];
  today?: string;
}): Record<string, string> {
  const time = schedule?.time ?? scheduleShifts[0].time;
  return {
    date: schedule?.date ?? today,
    time,
    staff:
      schedule?.staff ??
      staff.find((person) => ['Tersedia', 'Bertugas'].includes(person.status))
        ?.name ??
      '',
    isDaily: schedule?.isDaily ? 'true' : 'false',
    status: schedule?.status ?? 'Terjadwal',
  };
}

/** Petugas yang bisa dipilih untuk shift ini (yang sekarang tetap ditampilkan). */
export function scheduleStaffOptions(staff: Staff[], current?: string) {
  return [
    ...new Set([
      ...staff
        .filter(
          (person) =>
            (person.name === current && person.status !== 'Masa Training') ||
            ['Tersedia', 'Bertugas'].includes(person.status),
        )
        .map((person) => person.name),
    ]),
  ];
}

/** Opsi status jadwal dari konfigurasi resource. */
export function scheduleStatusOptions() {
  return (
    resources.schedules.fields.find((field) => field.name === 'status')
      ?.options ?? []
  );
}
