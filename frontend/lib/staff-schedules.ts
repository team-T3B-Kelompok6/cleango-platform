import type { Order, Schedule, Staff } from '@/types';

export function timeRange(value: string): [number, number] | null {
  const match =
    /^(\d{1,2})[:.](\d{2})\s*[–—-]\s*(\d{1,2})[:.](\d{2})(?:\s*WIB)?$/.exec(
      value.trim(),
    );
  if (!match) return null;
  const [startHour, startMinute, endHour, endMinute] = match
    .slice(1)
    .map(Number);
  if (startHour > 23 || endHour > 23 || startMinute > 59 || endMinute > 59)
    return null;
  const start = startHour * 60 + startMinute,
    end = endHour * 60 + endMinute;
  return end > start ? [start, end] : null;
}
export function overlaps(left: string, right: string) {
  const a = timeRange(left),
    b = timeRange(right);
  return !!a && !!b && a[0] < b[1] && b[0] < a[1];
}
/** Jam mulai dari "HH:MM" (slot pesanan) atau "HH.MM–HH.MM WIB" (shift). */
export function startMinutes(value: string): number | null {
  const single = /^(\d{1,2})[:.](\d{2})$/.exec(value.trim());
  if (single) {
    const hour = Number(single[1]),
      minute = Number(single[2]);
    return hour <= 23 && minute <= 59 ? hour * 60 + minute : null;
  }
  return timeRange(value)?.[0] ?? null;
}
export function scheduleCovers(
  schedule: Schedule,
  order: Pick<Order, 'date' | 'time' | 'staff'>,
) {
  const shift = timeRange(schedule.time);
  const taskStart = startMinutes(order.time);
  // Shift harian berlaku setiap hari; shift reguler hanya pada tanggal shift.
  const dateMatches = schedule.isDaily || schedule.date === order.date;
  return (
    order.staff.includes(schedule.staff) &&
    dateMatches &&
    !!shift &&
    taskStart !== null &&
    taskStart >= shift[0] &&
    taskStart <= shift[1]
  );
}
export function linkedOrders(schedule: Schedule, orders: Order[]) {
  return orders.filter(
    (order) => order.status !== 'Batal' && scheduleCovers(schedule, order),
  );
}
export function assignmentIssue(
  person: Staff,
  order: Order,
  schedules: Schedule[],
  orders: Order[],
) {
  if (!['Tersedia', 'Bertugas'].includes(person.status))
    return 'Petugas sedang tidak tersedia.';
  const existing = orders
    .find((item) => item.id === order.id)
    ?.staff.includes(person.name);
  if (person.status === 'Bertugas' && !existing)
    return 'Petugas sedang bertugas.';
  if (
    orders.some((other) => {
      if (other.id === order.id || !other.staff.includes(person.name))
        return false;
      if (['Selesai', 'Batal'].includes(other.status)) return false;
      const stage = other.staffProgress?.find(
        (item) => item.staffName === person.name,
      )?.stage;
      return stage
        ? ['en_route', 'working'].includes(stage)
        : ['Menuju Lokasi', 'Sedang Dikerjakan'].includes(other.status);
    })
  )
    return 'Petugas masih menjalankan tugas lain.';
  const candidate = { ...order, staff: [person.name] };
  if (
    orders.some(
      (other) =>
        other.id !== order.id &&
        !['Batal', 'Selesai'].includes(other.status) &&
        other.date === order.date &&
        other.staff.includes(person.name) &&
        other.staffProgress?.find((item) => item.staffName === person.name)
          ?.stage !== 'completed' &&
        overlaps(other.time, order.time),
    )
  )
    return 'Sudah ditugaskan pada pesanan lain di jam yang sama.';
  // Shift wajib: petugas harus punya shift aktif mencakup jam mulai pesanan.
  // Setiap hari berlaku hingga shift dinonaktifkan.
  const personSchedules = schedules.filter(
    (s) => s.staff === person.name,
  );
  const covered = personSchedules.some(
    (s) => s.status !== 'Nonaktif' && scheduleCovers(s, candidate),
  );
  if (!covered) return 'Shift tidak mencakup jam pesanan.';
  return '';
}
export function scheduleIssue(
  schedule: Schedule,
  schedules: Schedule[],
  orders: Order[],
  previous?: Schedule,
) {
  if (!timeRange(schedule.time))
    return 'Isi rentang jam yang valid, misalnya 08.00–12.00 WIB.';
  if (
    schedule.status !== 'Nonaktif' &&
    schedules.some(
      (other) =>
        other.id !== schedule.id &&
        other.status !== 'Nonaktif' &&
        other.staff === schedule.staff &&
        overlaps(other.time, schedule.time),
    )
  )
    return 'Petugas sudah memiliki shift pada jam yang bertumpuk.';
  const active = previous
    ? linkedOrders(previous, orders).filter(
        (order) => order.status !== 'Selesai',
      )
    : [];
  if (
    active.some(
      (order) =>
        !['Terjadwal', 'Berlangsung'].includes(schedule.status) ||
        !scheduleCovers(schedule, order),
    )
  )
    return 'Shift masih dipakai pesanan aktif. Pindahkan penugasan pesanan terlebih dahulu.';
  return '';
}
