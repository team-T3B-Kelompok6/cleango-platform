export interface ReportSummary {
  from: string;
  to: string;
  revenue: number;
  paidOrders: number;
  completedOrders: number;
  activeOrders: number;
  cancelledOrders: number;
  averageRating: number | null;
}

export type RiskType =
  | 'late_departure'
  | 'late_arrival'
  | 'location_inactive'
  | 'no_show';
export type RiskSeverity = 'low' | 'medium' | 'high';
export type AlertStatus = 'open' | 'acknowledged' | 'resolved';

export type ReportActiveStatus = 'confirmed' | 'assigned' | 'departed' | 'en_route' | 'in_progress';
export interface RiskRule {
  type: RiskType;
  severity: RiskSeverity;
  message: string;
  eligibleStatuses: readonly ReportActiveStatus[];
  condition:
    | { kind: 'past_schedule' }
    | { kind: 'late_start'; graceMinutes: number }
    | { kind: 'stale_location'; staleMinutes: number; linkStatus: 'active' };
}
export interface RiskDetectionPolicy {
  rules: readonly RiskRule[];
  activeAlertStatuses: readonly AlertStatus[];
  initialStatus: AlertStatus;
}
export type AlertStatusCommand = { adminId: number } & (
  | { status: 'acknowledged'; timestamp: 'acknowledgedAt' }
  | { status: 'resolved'; timestamp: 'resolvedAt' }
);

export interface RiskAlert {
  id: string;
  bookingId: string;
  bookingCode: string;
  customer: string;
  riskType: RiskType;
  severity: RiskSeverity;
  message: string;
  status: AlertStatus;
  detectedAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
}

// Nilai mentah dari database; konversi angka/null dilakukan service.
export interface ReportSummaryRecord {
  revenue: number | string | null;
  paidOrders: number | string | null;
  completedOrders: number | string | null;
  activeOrders: number | string | null;
  cancelledOrders: number | string | null;
  averageRating: number | string | null;
}

// Tanggal tetap Date di repository; service memformat ISO untuk DTO.
export interface RiskAlertRecord {
  id: number;
  bookingId: number;
  bookingCode: string;
  customer: string;
  riskType: RiskType;
  severity: RiskSeverity;
  message: string;
  status: AlertStatus;
  detectedAt: Date;
  acknowledgedAt: Date | null;
  resolvedAt: Date | null;
}
