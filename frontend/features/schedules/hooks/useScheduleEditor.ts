'use client';
import { useId, useState } from 'react';
import type { Schedule, Staff } from '@/types';
import { shiftOf } from '@/lib/resources';
import {
  scheduleFormValues,
  scheduleStaffOptions,
} from '../data/scheduleRules';

/** State form tambah/ubah jadwal: nilai awal, slot shift, dan opsi petugas. */
export function useScheduleEditor({
  schedule,
  staff,
}: {
  schedule?: Schedule;
  staff: Staff[];
}) {
  const uid = useId();
  const [values, setValues] = useState<Record<string, string>>(() =>
    scheduleFormValues({ schedule, staff }),
  );

  function set(name: string, value: string) {
    setValues((previous) => ({ ...previous, [name]: value }));
  }

  return {
    uid,
    values,
    set,
    selectedShift: shiftOf(values.time),
    person: staff.find((person) => person.name === values.staff),
    options: scheduleStaffOptions(staff, schedule?.staff),
  };
}
