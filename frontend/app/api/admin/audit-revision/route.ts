import { cookies } from 'next/headers';
import { ApiError, SESSION_COOKIE } from '@/lib/api';
import { auditFilters } from '@/lib/audit';
import { listAuditLogs } from '@/features/audit/api/auditApi';

const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: Request) {
  if (!(await cookies()).has(SESSION_COOKIE)) {
    return new Response(null, { status: 401, headers });
  }

  const query = Object.fromEntries(new URL(request.url).searchParams);
  const { filters, error } = auditFilters(query);
  if (error) return new Response(null, { status: 400, headers });

  try {
    const { data, meta } = await listAuditLogs({ ...filters, page: 1 });
    return Response.json(
      { first: data[0]?.id ?? '', total: meta.total },
      { headers },
    );
  } catch (error) {
    if (error instanceof ApiError) {
      return new Response(null, { status: error.status, headers });
    }
    throw error;
  }
}
