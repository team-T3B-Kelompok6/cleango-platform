export type PaymentSessionStatus =
  | 'creating'
  | 'active'
  | 'completed'
  | 'expired'
  | 'canceled'
  | 'unknown';

export type PaymentSessionMethod = 'qris' | 'dana' | 'gopay';

export type PaymentSession = {
  id: number;
  bookingId: number;
  referenceId: string;
  sessionId: string | null;
  method: PaymentSessionMethod;
  amount: number;
  checkoutUrl: string | null;
  expiresAt: Date | null;
  status: PaymentSessionStatus;
  createdAt: Date;
  updatedAt: Date;
};

export type PaymentSessionInsert = {
  bookingId: number;
  referenceId: string;
  method: PaymentSessionMethod;
  amount: number;
};

export type PaymentSessionUpdate = {
  sessionId?: string | null;
  checkoutUrl?: string | null;
  expiresAt?: Date | null;
  status?: PaymentSessionStatus;
};
