'use client';
import { useActionState, type ReactNode } from 'react';
import type { Schedule, Staff } from '@/types';
import { scheduleShifts } from '@/lib/resources';
import { scheduleStatusOptions } from '../data/scheduleRules';
import {
  DialogBody,
  DialogFooter,
  StatusBadge,
  UiIcon,
  buttonVariants,
  SubmitButton,
} from '@/components/ui';
import { useScheduleEditor } from '../hooks/useScheduleEditor';
import { StaffAvatar } from '@/components/ui/StaffAvatar';
import { cn } from '@/lib/cn';
import { CancelButton } from '@/components/booking/editors/CancelButton';
import { Field } from '@/components/booking/editors/Field';
import { FormFeedback } from '@/components/booking/editors/FormFeedback';
import {
  errorClass,
  formClass,
  gridClass,
  inputClass,
  labelClass,
  panelCaptionClass,
  panelClass,
  panelTitleClass,
  type Action,
} from '@/components/booking/editors/data';

export function ScheduleEditor({
  schedule,
  staff,
  action,
}: {
  schedule?: Schedule;
  staff: Staff[];
  action: Action;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const { uid, values, set, selectedShift, person, options } =
    useScheduleEditor({ schedule, staff });
  function props(name: string) {
    return {
      id: uid + name,
      name,
      required: true,
      value: values[name],
      onChange: (
        event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
      ) => set(name, event.target.value),
      'aria-invalid': !!state.errors?.[name],
      'aria-describedby': state.errors?.[name]
        ? uid + name + '-error'
        : undefined,
    };
  }
  function field(name: string, label: string, input: ReactNode, wide = false) {
    return (
      <Field
        id={uid + name}
        label={label}
        error={state.errors?.[name]}
        wide={wide}
        required
      >
        {input}
      </Field>
    );
  }
  return (
    <form action={formAction} className={formClass}>
      <DialogBody className="flex flex-1 flex-col gap-20">
        <div className={panelClass}>
          <StaffAvatar name={values.staff} src={person?.photoUrl} />
          <div className="min-w-0">
            <strong className={panelTitleClass}>
              {values.staff || 'Petugas belum ditugaskan'}
            </strong>
            <p className={cn(panelCaptionClass, 'mt-3')}>
              {person?.skills?.join(' · ') || 'Kru kebersihan'}
            </p>
            {person && (
              <StatusBadge status={person.status} className="mt-6 text-xs" />
            )}
          </div>
        </div>
        <fieldset disabled={pending} className={gridClass}>
          {field(
            'staff',
            'Pilih petugas / kru kebersihan',
            <select {...props('staff')} className={inputClass}>
              {options.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>,
            true,
          )}
          <fieldset
            className="col-span-full m-0 min-w-0 border-0 p-0"
            aria-describedby={
              state.errors?.time ? uid + 'time-error' : undefined
            }
          >
            <legend className={labelClass}>Shift kerja</legend>
            <input type="hidden" name="time" value={values.time} />
            <div className="grid grid-cols-3 gap-10 max-sm:grid-cols-1">
              {scheduleShifts.map(({ name, time }) => (
                <label
                  key={name}
                  className={cn(
                    'flex min-w-0 cursor-pointer items-center justify-center gap-6 rounded-control border border-line bg-canvas px-12 py-10 text-sm max-sm:justify-start',
                    selectedShift === name &&
                      'border-line-strong bg-accent-soft text-accent',
                  )}
                >
                  <input
                    type="radio"
                    name="shift"
                    className="m-0"
                    value={name}
                    checked={selectedShift === name}
                    onChange={() => set('time', time)}
                  />
                  {name}
                </label>
              ))}
            </div>
            {state.errors?.time && (
              <small id={uid + 'time-error'} className={errorClass}>
                {state.errors.time}
              </small>
            )}
          </fieldset>
          {field(
            'date',
            'Tanggal shift',
            <input type="date" {...props('date')} className={inputClass} />,
          )}
          <div className="col-span-full min-w-0">
            <label className="flex items-center gap-8 cursor-pointer">
              <input
                type="checkbox"
                name="isDaily"
                value="true"
                checked={values.isDaily === 'true'}
                onChange={(e) =>
                  set('isDaily', e.target.checked ? 'true' : 'false')
                }
                className="rounded border-line"
              />
              <span className="text-sm font-medium">
                Berlaku setiap hari (Shift Harian)
              </span>
            </label>
          </div>
          <div className="col-span-full min-w-0">
            <fieldset className="m-0 min-w-0 border-0 p-0">
              <legend className={labelClass}>Status jadwal</legend>
              <div className="grid grid-cols-4 gap-10 max-sm:grid-cols-1">
                {scheduleStatusOptions().map((status) => (
                  <label
                    key={status}
                    className={cn(
                      'flex min-w-0 cursor-pointer items-center justify-center gap-6 rounded-control border border-line bg-canvas px-6 py-10 text-sm max-sm:justify-start max-sm:px-12',
                      values.status === status &&
                        'border-line-strong bg-accent-soft text-accent',
                    )}
                  >
                    <input
                      type="radio"
                      name="status"
                      className="m-0"
                      value={status}
                      checked={values.status === status}
                      onChange={() => set('status', status)}
                    />
                    {status}
                  </label>
                ))}
              </div>
              {state.errors?.status && (
                <small className={errorClass}>{state.errors.status}</small>
              )}
            </fieldset>
          </div>
        </fieldset>
        <FormFeedback state={state} />
      </DialogBody>
      <DialogFooter className="items-center">
        <CancelButton href="/jadwal" />
        <SubmitButton className={buttonVariants({ variant: 'primary' })}>
          <UiIcon name="tick" />
          {schedule ? 'Simpan Perubahan Jadwal' : 'Simpan Jadwal'}
        </SubmitButton>
      </DialogFooter>
    </form>
  );
}
