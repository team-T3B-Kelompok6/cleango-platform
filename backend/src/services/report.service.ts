import { database } from '../config/database.js';
import { createReportRepository } from '../repositories/report.repository.js';
import type {
  AlertStatus,
  ReportSummary,
  ReportSummaryRecord,
  RiskAlert,
  RiskAlertRecord,
  RiskDetectionPolicy,
  ReportActiveStatus,
} from '../types/report.js';

const repository = createReportRepository(database);

export const ACTIVE_BOOKING_STATUSES: readonly ReportActiveStatus[] = [
  'confirmed', 'assigned', 'departed', 'en_route', 'in_progress',
];
export const RISK_DETECTION_POLICY: RiskDetectionPolicy = {
  activeAlertStatuses: ['open', 'acknowledged'],
  initialStatus: 'open',
  rules: [
    {
      type: 'no_show', severity: 'high',
      eligibleStatuses: ['assigned', 'departed', 'en_route'],
      condition: { kind: 'past_schedule' },
      message: 'Petugas belum menyelesaikan pesanan yang jadwalnya sudah lewat.',
    },
    {
      type: 'late_arrival', severity: 'medium',
      eligibleStatuses: ['assigned', 'departed', 'en_route'],
      condition: { kind: 'late_start', graceMinutes: 30 },
      message: 'Petugas belum tiba 30 menit setelah jadwal mulai.',
    },
    {
      type: 'location_inactive', severity: 'low',
      eligibleStatuses: ['in_progress'],
      condition: { kind: 'stale_location', staleMinutes: 15, linkStatus: 'active' },
      message: 'Lokasi petugas tidak diperbarui lebih dari 15 menit saat bekerja.',
    },
  ],
};

function mapSummary(from: string, to: string, row: ReportSummaryRecord): ReportSummary {
  const rating = row.averageRating === null ? null : Number(row.averageRating);
  return {
    from,
    to,
    revenue: Number(row.revenue ?? 0),
    paidOrders: Number(row.paidOrders ?? 0),
    completedOrders: Number(row.completedOrders ?? 0),
    activeOrders: Number(row.activeOrders ?? 0),
    cancelledOrders: Number(row.cancelledOrders ?? 0),
    averageRating: rating === null || Number.isNaN(rating) ? null : rating,
  };
}

function mapAlert(row: RiskAlertRecord): RiskAlert {
  return {
    id: String(row.id),
    bookingId: String(row.bookingId),
    bookingCode: row.bookingCode,
    customer: row.customer,
    riskType: row.riskType,
    severity: row.severity,
    message: row.message,
    status: row.status,
    detectedAt: new Date(row.detectedAt).toISOString(),
    acknowledgedAt: row.acknowledgedAt
      ? new Date(row.acknowledgedAt).toISOString()
      : null,
    resolvedAt: row.resolvedAt ? new Date(row.resolvedAt).toISOString() : null,
  };
}

/**
 * Revenue hanya menghitung pembayaran yang benar-benar settled; nilai booking
 * saja bukan pendapatan.
 */
export async function getReportSummary(from: string, to: string): Promise<ReportSummary> {
  return mapSummary(from, to, await repository.getSummary(from, to, ACTIVE_BOOKING_STATUSES));
}

export function detectRiskAlerts(): Promise<number> {
  return repository.detectRiskAlerts(RISK_DETECTION_POLICY);
}

export async function listRiskAlerts(status?: AlertStatus): Promise<RiskAlert[]> {
  const rows = await repository.listRiskAlerts(status);
  return rows.map(mapAlert);
}

export async function updateAlertStatus(
  id: number,
  status: 'acknowledged' | 'resolved',
  adminId: number,
): Promise<RiskAlert | null> {
  const row = await repository.updateAlertStatus(id, {
    ...(status === 'acknowledged'
      ? { status, timestamp: 'acknowledgedAt' as const }
      : { status, timestamp: 'resolvedAt' as const }),
    adminId,
  });
  return row ? mapAlert(row) : null;
}
