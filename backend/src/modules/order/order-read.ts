import type { RowDataPacket } from 'mysql2';
import { reportAfterBookingId } from '../../lib/report-scope.js';
import { addressSql } from '../../lib/address-display.js';
import { statusLabel } from './order-status.js';
import { pool } from '../../lib/db.js';
import { filterAdminOrderRows } from '../../services/order-cancellation.service.js';
import { enrichOrdersWithTiming } from '../../services/order-timing.service.js';
import type { OrderTiming } from '../../types/order-timing.js';
import { orderDetailService } from '../../services/order-detail.service.js';

export type DatabaseOrderStatus =
  | 'awaiting_payment'
  | 'confirmed'
  | 'assigned'
  | 'departed'
  | 'en_route'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'rescheduled';

interface OrderRow extends RowDataPacket {
  id: number;
  customerId: number;
  customerArchived: number | boolean;
  customer: string;
  address: string;
  latitude: number | string | null;
  longitude: number | string | null;
  service: string;
  price: number;
  servicePrice: number;
  discountAmount: number;
  date: string;
  time: string;
  staffNames: string;
  databaseStatus: DatabaseOrderStatus;
  paymentStatus: string | null;
  paymentMethod: string | null;
  notes: string;
  bookingCode: string | null;
}

export interface Order extends OrderTiming {
  id: string;
  customerId: string;
  customerArchived: boolean;
  customer: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  service: string;
  price: number;
  servicePrice: number;
  discountAmount: number;
  platformFee?: number;
  promoId?: number | null;
  promoCode?: string | null;
  paidAt?: string | null;
  date: string;
  time: string;
  staff: string[];
  status:
    | 'Menunggu Assign'
    | 'Menunggu Lokasi'
    | 'Menuju Lokasi'
    | 'Sedang Dikerjakan'
    | 'Selesai'
    | 'Batal';
  notes: string;
  paymentStatus: string | null;
  paymentMethod: string | null;
  /** Kode booking persisten (CG-xxxxxx); string kosong pada baris lama. */
  bookingCode: string;
}

const orderSelect = `SELECT b.id, b.customer_id AS customerId,
  u.name AS customer,
  (u.archived_at IS NOT NULL) AS customerArchived,
  ${addressSql('a')} AS address,
  a.latitude, a.longitude,
  s.name AS service, b.total_amount AS price,
  b.service_price AS servicePrice, b.discount_amount AS discountAmount,
  DATE_FORMAT(b.scheduled_date, '%Y-%m-%d') AS date,
  TIME_FORMAT(b.scheduled_start_time, '%H:%i') AS time,
  COALESCE((
    SELECT GROUP_CONCAT(c.name ORDER BY ca.assigned_at SEPARATOR '|||')
    FROM cleaner_assignments ca
    INNER JOIN cleaners c ON c.id = ca.cleaner_id
    WHERE ca.booking_id = b.id
  ), '') AS staffNames,
  b.status AS databaseStatus,
  p.status AS paymentStatus,
  p.method AS paymentMethod,
  COALESCE(b.customer_notes, '') AS notes,
  b.booking_code AS bookingCode
  FROM bookings b
  INNER JOIN users u ON u.id = b.customer_id
  INNER JOIN addresses a ON a.id = b.address_id
  INNER JOIN services s ON s.id = b.service_id
  LEFT JOIN payments p ON p.booking_id = b.id`;

function apiStatus(status: DatabaseOrderStatus): Order['status'] {
  return statusLabel(status) as Order['status'];
}

function mapOrder(row: OrderRow): Order {
  return {
    id: String(row.id),
    customerId: String(row.customerId),
    customerArchived: Boolean(row.customerArchived),
    customer: row.customer,
    address: row.address,
    latitude: row.latitude === null ? null : Number(row.latitude),
    longitude: row.longitude === null ? null : Number(row.longitude),
    service: row.service,
    price: row.price,
    servicePrice: Number(row.servicePrice),
    discountAmount: Number(row.discountAmount),
    date: row.date,
    time: row.time,
    staff: row.staffNames ? row.staffNames.split('|||') : [],
    status: apiStatus(row.databaseStatus),
    notes: row.notes,
    paymentStatus: row.paymentStatus ?? null,
    paymentMethod: row.paymentMethod ?? null,
    bookingCode: row.bookingCode || '',
    createdAt: null,
    updatedAt: null,
    completedAt: null,
    activityAt: null,
  };
}

export async function listOrders(includeArchivedCustomers = false): Promise<Order[]> {
  const reportFloor = includeArchivedCustomers ? reportAfterBookingId() : 0;
  const [rows] = await pool.query<OrderRow[]>(
    `${orderSelect}
     WHERE (p.id IS NULL OR p.method = 'cash' OR p.status IN ('paid', 'refunded'))
        AND b.status <> 'awaiting_payment'
        ${includeArchivedCustomers ? '' : 'AND u.archived_at IS NULL'}
        ${reportFloor ? 'AND b.id > ?' : ''}
      ORDER BY b.created_at DESC, b.id DESC`,
    reportFloor ? [reportFloor] : [],
  );
  const visible = await filterAdminOrderRows(rows);
  return enrichOrdersWithTiming(visible.map(mapOrder));
}

export async function findOrder(id: number): Promise<Order | null> {
  const [rows] = await pool.query<OrderRow[]>(
    `${orderSelect} WHERE b.id = ? AND u.archived_at IS NULL LIMIT 1`,
    [id],
  );
  const row = rows[0];
  if (!row) return null;
  const [timed] = await enrichOrdersWithTiming([mapOrder(row)]);
  return timed
    ? { ...timed, ...(await orderDetailService.findPricing(id)) }
    : null;
}
