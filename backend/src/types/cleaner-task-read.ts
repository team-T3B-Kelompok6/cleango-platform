export type TaskStage = 'assigned' | 'en_route' | 'working' | 'completed';

export type LinkStatus = 'active' | 'expired' | 'revoked' | 'completed';

export interface TaskRow {
  assignmentId: number;
  bookingId: number;
  customerId: number;
  cleanerId: number;
  linkStatus: LinkStatus;
  linkExpiresAt: Date;
  linkTokenEnc: string | null;
  departedAt: Date | null;
  arrivedAt: Date | null;
  startedAt: Date | number | null;
  completedAt: Date | null;
  updatedAt: Date;
  orderStatus: string;
  customerName: string;
  customerPhone: string | null;
  address: string | null;
  serviceName: string;
  serviceDurationMinutes: number;
  staffName: string;
  orderDate: string;
  orderTime: string;
  notes: string | null;
  locationSharingStartedAt: Date | null;
  latitude: number | null;
  longitude: number | null;
  locationUpdatedAt: number | null;
  destinationLatitude: number | null;
  destinationLongitude: number | null;
  summary: string | null;
  reportChecked: number | null;
}
