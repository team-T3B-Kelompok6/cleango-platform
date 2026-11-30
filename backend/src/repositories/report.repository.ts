import {
  and,
  avg,
  count,
  desc,
  eq,
  gt,
  inArray,
  ne,
  notExists,
  sql,
} from 'drizzle-orm';
import type { database } from '../config/database.js';
import { reportAfterBookingId } from '../lib/report-scope.js';
import { bookingRiskAlerts } from '../models/booking-risk-alerts.js';
import { bookings } from '../models/bookings.js';
import { cleanerAssignments } from '../models/cleaner-assignments.js';
import { cleanerTaskStages } from '../models/cleaner-task-stages.js';
import { payments } from '../models/payments.js';
import { reviews } from '../models/reviews.js';
import { users } from '../models/users.js';
import type {
  AlertStatus,
  ReportSummaryRecord,
  RiskAlertRecord,
  RiskDetectionPolicy,
  RiskRule,
  ReportActiveStatus,
  AlertStatusCommand,
} from '../types/report.js';

type ReportDb = typeof database;
export type ReportExecutor = Pick<ReportDb, 'select' | 'insert' | 'update'>;

function rulePredicate({ condition }: RiskRule) {
  switch (condition.kind) {
    case 'past_schedule':
      return sql`${bookings.scheduledDate} < CURDATE()`;
    case 'late_start':
      return and(
        sql`${bookings.scheduledDate} = CURDATE()`,
        sql`ADDTIME(${bookings.scheduledStartTime}, SEC_TO_TIME(${condition.graceMinutes} * 60)) < CURTIME()`,
      );
    case 'stale_location':
      return and(
        sql`${cleanerAssignments.locationSharingStartedAt} IS NOT NULL`,
        eq(cleanerAssignments.linkStatus, condition.linkStatus),
        sql`${cleanerTaskStages.locationUpdatedAt} IS NOT NULL`,
        sql`${cleanerTaskStages.locationUpdatedAt} < DATE_SUB(NOW(), INTERVAL ${condition.staleMinutes} MINUTE)`,
      );
  }
}

const ALERT_COLUMNS = {
  id: bookingRiskAlerts.id,
  bookingId: bookingRiskAlerts.bookingId,
  bookingCode: bookings.bookingCode,
  customer: users.name,
  riskType: bookingRiskAlerts.riskType,
  severity: bookingRiskAlerts.severity,
  message: bookingRiskAlerts.message,
  status: bookingRiskAlerts.status,
  detectedAt: bookingRiskAlerts.detectedAt,
  acknowledgedAt: bookingRiskAlerts.acknowledgedAt,
  resolvedAt: bookingRiskAlerts.resolvedAt,
};

export function createReportRepository(executor: ReportExecutor) {
  return {
    async getSummary(from: string, to: string, activeStatuses: readonly ReportActiveStatus[]): Promise<ReportSummaryRecord> {
      const reportFloor = reportAfterBookingId();
      const bookingScope = reportFloor ? gt(bookings.id, reportFloor) : undefined;
      const paymentScope = reportFloor ? gt(payments.bookingId, reportFloor) : undefined;
      const reviewScope = reportFloor ? gt(reviews.bookingId, reportFloor) : undefined;
      const revenue =
          executor
            .select({ value: sql<string | number | null>`COALESCE(SUM(${payments.amount}), 0)` })
            .from(payments)
            .where(
              and(
                paymentScope,
                eq(payments.status, 'paid'),
                sql`DATE(${payments.paidAt}) BETWEEN ${from} AND ${to}`,
              ),
             );
      const paidOrders = executor
            .select({ value: count() })
            .from(payments)
            .where(
              and(
                paymentScope,
                eq(payments.status, 'paid'),
                sql`DATE(${payments.paidAt}) BETWEEN ${from} AND ${to}`,
              ),
             );
      const completedOrders = executor
            .select({ value: count() })
            .from(bookings)
            .where(
              and(
                bookingScope,
                eq(bookings.status, 'completed'),
                sql`DATE(${bookings.completedAt}) BETWEEN ${from} AND ${to}`,
              ),
             );
      const activeOrders = executor
            .select({ value: count() })
            .from(bookings)
            .where(
              and(
                bookingScope,
                inArray(bookings.status, [...activeStatuses]),
                sql`${bookings.scheduledDate} BETWEEN ${from} AND ${to}`,
                notExists(
                  executor
                    .select({ one: sql`1` })
                    .from(payments)
                    .where(
                      and(
                        eq(payments.bookingId, bookings.id),
                        ne(payments.method, 'cash'),
                        ne(payments.status, 'paid'),
                      ),
                    ),
                ),
              ),
             );
      const cancelledOrders = executor
            .select({ value: count() })
            .from(bookings)
            .where(
              and(
                bookingScope,
                eq(bookings.status, 'cancelled'),
                sql`${bookings.scheduledDate} BETWEEN ${from} AND ${to}`,
              ),
             );
      const averageRating = executor
            .select({ value: avg(reviews.rating) })
            .from(reviews)
            .where(and(reviewScope, sql`DATE(${reviews.createdAt}) BETWEEN ${from} AND ${to}`));
      // Scalar builders tidak dieksekusi terpisah; anchor selalu menghasilkan satu baris.
      const [row] = await executor.select({
        revenue: sql<ReportSummaryRecord['revenue']>`(${revenue})`,
        paidOrders: sql<number>`(${paidOrders})`,
        completedOrders: sql<number>`(${completedOrders})`,
        activeOrders: sql<number>`(${activeOrders})`,
        cancelledOrders: sql<number>`(${cancelledOrders})`,
        averageRating: sql<ReportSummaryRecord['averageRating']>`(${averageRating})`,
      }).from(sql`(SELECT 1) AS report_anchor`);
      if (!row) throw new Error('report summary kosong');
      return row;
    },

    async detectRiskAlerts(policy: RiskDetectionPolicy): Promise<number> {
      let created = 0;
      for (const rule of policy.rules) {
        // NOT EXISTS menjaga satu alert aktif per booking dan risk type.
        const selection = executor
          .select({
            // MySQL menghasilkan auto increment ketika kolom ID menerima NULL.
            id: sql<null>`NULL`.as('id'),
            bookingId: bookings.id,
            riskType: sql<RiskRule['type']>`${rule.type}`.as('risk_type'),
            severity: sql<RiskRule['severity']>`${rule.severity}`.as('severity'),
            message: sql<string>`${rule.message}`.as('message'),
            status: sql<AlertStatus>`${policy.initialStatus}`.as('status'),
            detectedAt: sql<Date>`NOW()`.as('detected_at'),
            acknowledgedBy: sql<null>`NULL`.as('acknowledged_by'),
            acknowledgedAt: sql<null>`NULL`.as('acknowledged_at'),
            resolvedAt: sql<null>`NULL`.as('resolved_at'),
          })
          .from(bookings)
          .leftJoin(cleanerAssignments, eq(cleanerAssignments.bookingId, bookings.id))
          .leftJoin(cleanerTaskStages, eq(cleanerTaskStages.assignmentId, cleanerAssignments.id))
          .where(
            and(
              inArray(bookings.status, [...rule.eligibleStatuses]),
              rulePredicate(rule),
              notExists(
                executor
                  .select({ one: sql`1` })
                  .from(bookingRiskAlerts)
                  .where(
                    and(
                      eq(bookingRiskAlerts.bookingId, bookings.id),
                      eq(bookingRiskAlerts.riskType, rule.type),
                      inArray(bookingRiskAlerts.status, [...policy.activeAlertStatuses]),
                    ),
                  ),
              ),
            ),
          );
        const [result] = await executor.insert(bookingRiskAlerts).select(selection);
        created += Number(result.affectedRows);
      }
      return created;
    },

    async listRiskAlerts(status?: AlertStatus): Promise<RiskAlertRecord[]> {
      return executor
        .select(ALERT_COLUMNS)
        .from(bookingRiskAlerts)
        .innerJoin(bookings, eq(bookings.id, bookingRiskAlerts.bookingId))
        .innerJoin(users, eq(users.id, bookings.customerId))
        .where(status ? eq(bookingRiskAlerts.status, status) : undefined)
        .orderBy(desc(bookingRiskAlerts.detectedAt), desc(bookingRiskAlerts.id))
        .limit(100);
    },

    async updateAlertStatus(
      id: number,
      command: AlertStatusCommand,
    ): Promise<RiskAlertRecord | null> {
      const [result] = await executor.update(bookingRiskAlerts).set({
        status: command.status,
        [command.timestamp]: sql`COALESCE(${bookingRiskAlerts[command.timestamp]}, NOW())`,
        acknowledgedBy: sql`COALESCE(${bookingRiskAlerts.acknowledgedBy}, ${command.adminId})`,
      }).where(eq(bookingRiskAlerts.id, id));
      if (!result.affectedRows) return null;
      const [row] = await executor
        .select(ALERT_COLUMNS)
        .from(bookingRiskAlerts)
        .innerJoin(bookings, eq(bookings.id, bookingRiskAlerts.bookingId))
        .innerJoin(users, eq(users.id, bookings.customerId))
        .where(eq(bookingRiskAlerts.id, id))
        .limit(1);
      return row ?? null;
    },
  };
}

export type ReportRepository = ReturnType<typeof createReportRepository>;
