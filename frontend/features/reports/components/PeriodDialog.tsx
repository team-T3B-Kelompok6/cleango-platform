import Link from 'next/link';
import { DialogBody, DialogFooter, buttonVariants } from '@/components/ui';
import { DialogCloseAction } from '@/components/ui/DialogTrigger';
import {
  reportHref,
  type ReportRange,
  type ReportTab,
} from '../data/reportRules';
import { REPORT_COPY } from '../data/reportCopy';

const inputClass =
  'min-h-44 w-full min-w-0 rounded-control border border-line bg-surface px-12 py-10 text-base text-ink';

/** Isi dialog periode: bulan dan/atau rentang dari–sampai tanggal. */
export function PeriodDialog({
  month,
  tab,
  range,
}: {
  month: string;
  tab: ReportTab;
  range: ReportRange | null;
}) {
  return (
    <form action="/laporan" method="get" className="flex min-h-0 flex-col">
      <input type="hidden" name="tab" value={tab} />
      <DialogBody className="flex flex-col gap-12">
        <label className="flex flex-col gap-8 text-sm font-semibold text-ink-soft">
          {REPORT_COPY.period.label}
          <input
            name="month"
            type="month"
            defaultValue={month}
            className={inputClass}
          />
        </label>
        <div className="grid grid-cols-2 gap-12 max-sm:grid-cols-1">
          <label className="flex flex-col gap-8 text-sm font-semibold text-ink-soft">
            {REPORT_COPY.period.from}
            <input
              name="from"
              type="date"
              defaultValue={range?.from}
              className={inputClass}
            />
          </label>
          <label className="flex flex-col gap-8 text-sm font-semibold text-ink-soft">
            {REPORT_COPY.period.to}
            <input
              name="to"
              type="date"
              defaultValue={range?.to}
              className={inputClass}
            />
          </label>
        </div>
        <p className="text-sm leading-[1.6] text-ink-muted">
          Rentang dari–sampai default 7 hari terakhir. Kosongkan atau pilih
          “Semua periode” untuk menampilkan seluruh transaksi selesai.
        </p>
      </DialogBody>
      <DialogFooter className="items-center">
        <DialogCloseAction />
        <Link
          className={buttonVariants({ variant: 'ghost' })}
          href={reportHref({ tab, all: true })}
        >
          {REPORT_COPY.period.all}
        </Link>
        <button
          type="submit"
          className={buttonVariants({ variant: 'primary' })}
        >
          {REPORT_COPY.period.apply}
        </button>
      </DialogFooter>
    </form>
  );
}
