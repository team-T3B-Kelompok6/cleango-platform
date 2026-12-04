export interface ServiceBookingFacts {
  id: number;
  name: string;
  price: number;
  active: boolean;
}

export interface OwnedBookingAddress {
  id: number;
  label: string;
}

export interface CustomerBookingFields {
  id: number;
  code: string;
  date: string;
  time: string;
  service: string;
  serviceImage: string | null;
  serviceDurationMinutes: number;
  servicePrice: number;
  platformFee: number;
  discountAmount: number;
  totalAmount: number;
  paymentStatus: string | null;
  paymentMethod: string | null;
  refundDeadlineAt: Date | null;
  checkoutUrl: string | null;
  holdUntil: Date | null;
  notes: string;
  hasReview: number;
  reviewRating: number | null;
  reviewComment: string | null;
  reviewEditable: number;
  reviewPhotoIds: string | null;
  reviewPhotos: string | null;
  addressLabel: string;
  landmark: string | null;
  recipientName: string;
  recipientPhone: string | null;
  cleanerName: string | null;
  cleanerPhotoUrl: string | null;
  cleanerPhone: string | null;
  cleanerCompletedBookings: number | string | null;
  address: string;
}

export interface CustomerBookingFacts extends CustomerBookingFields {
  status: string;
  assignmentId: number | null;
  holdValid: number;
}

export interface CustomerBookingDetail extends CustomerBookingFields {
  status: string;
  promoCode: string | null;
  canCancel: boolean;
  canReschedule: boolean;
}

export interface CustomerBookingListFacts extends CustomerBookingFacts {
  reviewDeadlineAt: Date | null;
  startedAt: number | null;
  latitude: number | null;
  longitude: number | null;
}

export interface CustomerBookingRow extends CustomerBookingFields {
  reviewDeadlineAt: Date | null;
  databaseStatus: string;
  startedAt: Date | number | null;
  latitude: number | null;
  longitude: number | null;
  canCancel: number;
  canReschedule: number;
}
