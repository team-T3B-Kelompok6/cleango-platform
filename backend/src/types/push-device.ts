// Baris customer_push_devices; token_hash disimpan sebagai binary(32).
export interface CustomerPushDevice {
  tokenHash: Buffer;
  userId: number;
  token: string;
  updatedAt: Date;
}
