import { get, type ApiListEnvelope } from '@/lib/api';
import { withOrderWorkTimes } from '@/lib/order-work-times';
import type { Order, Search } from '@/types';
import { PageHeader, Pagination } from '@/components/ui';
import {
  completedOrders,
  groupReport,
  parseReportMonth,
  paymentBreakdown,
  reportCompletionDate,
  reportHref,
  reportMonthLabel,
  reportRange,
  reportRangeLabel,
  reportSummary,
  reportTab,
  weeklyTotals,
  REPORT_TABS,
} from '../data/reportRules';
import { paginate, parsePage } from '@/lib/pagination';
import { ReportActions } from '../components/ReportActions';
import { ReportMetrics } from '../components/ReportMetrics';
import { ReportTabs } from '../components/ReportTabs';
import { ReportList } from '../components/ReportList';
import { RevenueChart } from '../components/RevenueChart';
import { PaymentBreakdown } from '../components/PaymentBreakdown';
import { REPORT_COPY } from '../data/reportCopy';

/** Halaman laporan: ambil data, hitung ringkasan, lalu serahkan ke bagian UI. */
export async function ReportPage({ params }: { params: Search }) {
  const month = parseReportMonth(params.month);
  const tab = reportTab(params.tab);
  const range = reportRange(params);
  const all = params.all === '1';
  const orders = await withOrderWorkTimes(
    (await get<ApiListEnvelope<Order>>('/orders?view=report')).data,
  );
  const visible = completedOrders(orders, month, range);
  const legacyCompletion = visible.filter(
    (order) => !reportCompletionDate(order).fromActual,
  ).length;
  const periodLabel = month ? reportMonthLabel(month) : reportRangeLabel(range);
  const { total, customers, count } = reportSummary(visible);
  const payments = paymentBreakdown(visible);
  const isSummary = tab === REPORT_TABS[0];
  const groups = isSummary ? [] : groupReport(visible, tab);
  const totalRows = isSummary ? visible.length : groups.length;
  const page = parsePage(params.page);
  const orderPage = isSummary ? paginate(visible, page) : null;
  const groupPage = isSummary ? null : paginate(groups, page);
  const paged = orderPage ??
    groupPage ?? { page: 1, pageCount: 1, from: 0, to: 0 };

  return (
    <div>
      <PageHeader
        title={REPORT_COPY.title}
        description={REPORT_COPY.description}
        actions={
          <ReportActions
            month={month}
            tab={tab}
            periodLabel={periodLabel}
            range={range}
            all={all}
          />
        }
      />
      <ReportMetrics
        total={total}
        customers={customers}
        count={count}
        legacyCompletion={legacyCompletion}
      />
      <div className="mt-24 grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-16 max-sm:grid-cols-1">
        <RevenueChart weeks={weeklyTotals(visible)} month={month} />
        <PaymentBreakdown
          entries={payments.entries}
          total={payments.total}
          missing={payments.missing}
        />
      </div>
      <ReportTabs month={month} tab={tab} range={range} all={all} />
      <ReportList
        key={tab}
        tab={tab}
        orders={orderPage?.shown ?? []}
        groups={groupPage?.shown ?? []}
        total={totalRows}
      />
      <Pagination
        page={paged.page}
        pageCount={paged.pageCount}
        from={paged.from}
        to={paged.to}
        total={totalRows}
        href={(page) => reportHref({ month, tab, page, range, all })}
        label={REPORT_COPY.title}
      />
    </div>
  );
}
