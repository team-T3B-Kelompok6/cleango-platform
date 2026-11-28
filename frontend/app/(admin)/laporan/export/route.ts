import { ApiError, list } from '@/lib/api';
import type { Order } from '@/types';
import {
  completedOrders,
  parseReportMonth,
  reportCsv,
  reportFilename,
  reportRange,
} from '@/features/reports/data/reportRules';
import { withOrderWorkTimes } from '@/lib/order-work-times';

export const dynamic = 'force-dynamic';

/** Unduh laporan pesanan selesai sebagai CSV. */
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const value = params.get('month');
    const month = parseReportMonth(value);
    if (value && !month)
      return Response.json({ message: 'Bulan tidak valid.' }, { status: 400 });
    const range = reportRange({
      from: params.get('from'),
      to: params.get('to'),
      all: params.get('all'),
    });
    const orders = completedOrders(
      await withOrderWorkTimes(await list<Order>('orders')),
      month,
      range,
    );
    return new Response(reportCsv(orders), {
      headers: {
        'Content-Type': 'text/csv;charset=utf-8',
        'Content-Disposition':
          'attachment; filename="' + reportFilename(month, range) + '"',
      },
    });
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return Response.json({ message: error.message }, { status: error.status });
  }
}
