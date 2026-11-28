export type AuditRevision = { first: string; total: number };

export async function readAuditRevision(
  query: string,
  signal: AbortSignal,
): Promise<AuditRevision | null> {
  const response = await fetch('/api/admin/audit-revision?' + query, {
    cache: 'no-store',
    signal,
  });
  if (!response.ok || response.redirected) return null;

  const data: Partial<AuditRevision> = await response.json();
  return typeof data?.first === 'string' && typeof data.total === 'number'
    ? { first: data.first, total: data.total }
    : null;
}
