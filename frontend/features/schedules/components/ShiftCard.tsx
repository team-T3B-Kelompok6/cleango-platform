import type { RecordData } from '@/types';
import { scheduleShifts, shiftOf } from '@/lib/resources';
import { StatusBadge } from '@/components/ui';
import { RecordActions } from '@/components/RecordActions';
import {
  cardBottomClass,
  cardClass,
  cardMetaClass,
  cardTitleClass,
} from '../data/scheduleStyles';

/** Satu kartu jadwal petugas. */
export function ShiftCard({
  schedule,
  edit,
}: {
  schedule: RecordData;
  edit: (item: RecordData, label?: string) => React.ReactNode;
}) {
  const shift = scheduleShifts.find(
    (item) => item.name === shiftOf(String(schedule.time)),
  );
  return (
    <article className={cardClass}>
      <StatusBadge status={String(schedule.status)} />
      <h3 className={cardTitleClass}>
        {String(schedule.staff || '') || 'Petugas belum dipilih'}
      </h3>
      <div className={cardBottomClass}>
        <span className={cardMetaClass}>
          {String(schedule.date)} · {shift?.time ?? String(schedule.time)}
        </span>
        <RecordActions resource="schedules" record={schedule} edit={edit} />
      </div>
    </article>
  );
}
