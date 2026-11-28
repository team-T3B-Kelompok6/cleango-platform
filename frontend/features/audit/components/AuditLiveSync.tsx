'use client';

import {
  useAuditRevision,
  type AuditSyncInput,
} from '../hooks/useAuditRevision';

export function AuditLiveSync(props: AuditSyncInput) {
  useAuditRevision(props);
  return null;
}
