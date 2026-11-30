import type { Response } from 'express';

export interface SendDataOptions {
  status?: number;
  message?: string;
  meta?: Record<string, unknown>;
}

export function sendData(
  response: Response,
  data: unknown,
  options: SendDataOptions = {},
): Response {
  const status = options.status ?? 200;
  const body: Record<string, unknown> = { data };
  if (options.message !== undefined) body.message = options.message;
  if (options.meta !== undefined) body.meta = options.meta;
  return response.status(status).json(body);
}

export function sendMessage(
  response: Response,
  message: string,
  status = 200,
): Response {
  return response.status(status).json({ message });
}
