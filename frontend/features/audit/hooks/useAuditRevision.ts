'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { readAuditRevision, type AuditRevision } from '../api/auditClientApi';

const INTERVAL_MS = 15000;

export type AuditSyncInput = AuditRevision & { query: string };

export function useAuditRevision({ query, first, total }: AuditSyncInput) {
  const router = useRouter();

  useEffect(() => {
    const controller = new AbortController();
    let busy = false;

    async function sync() {
      if (
        document.hidden ||
        busy ||
        document.querySelector('dialog[open]') ||
        document.activeElement?.matches('input, select, textarea')
      )
        return;
      busy = true;
      try {
        const revision = await readAuditRevision(query, controller.signal);
        if (
          revision &&
          !controller.signal.aborted &&
          (revision.first !== first || revision.total !== total)
        ) {
          router.refresh();
        }
      } catch {
        // The current list stays visible. The next poll retries.
      } finally {
        busy = false;
      }
    }

    const timer = window.setInterval(() => void sync(), INTERVAL_MS);
    document.addEventListener('visibilitychange', sync);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [first, query, router, total]);
}
