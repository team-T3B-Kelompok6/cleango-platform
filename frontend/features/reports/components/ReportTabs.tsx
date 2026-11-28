import Link from 'next/link';
import { Tabs } from '@/components/ui';
import { cn } from '@/lib/cn';
import {
  REPORT_TABS,
  reportHref,
  type ReportRange,
  type ReportTab,
} from '../data/reportRules';
import { REPORT_COPY } from '../data/reportCopy';

/** Tab jenis laporan; navigasi server lewat tautan. */
export function ReportTabs({
  month,
  tab,
  range,
  all = false,
}: {
  month: string;
  tab: ReportTab;
  range: ReportRange | null;
  all?: boolean;
}) {
  return (
    <Tabs label={REPORT_COPY.tabsLabel} className="my-16 min-h-40">
      {REPORT_TABS.map((label) => (
        <Link
          key={label}
          aria-current={tab === label ? 'page' : undefined}
          href={reportHref({ month, tab: label, range, all })}
          scroll={false}
          className={cn(
            'inline-flex min-h-40 items-center justify-center rounded-[7px] px-14 py-10 text-base whitespace-nowrap transition-colors',
            tab === label
              ? 'bg-accent font-semibold text-white'
              : 'font-medium text-ink-soft hover:bg-surface-tint',
          )}
        >
          {label}
        </Link>
      ))}
    </Tabs>
  );
}
