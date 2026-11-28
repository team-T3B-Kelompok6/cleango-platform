import type { RequestHandler } from 'express';

/** Bounded local protection; forwarded headers are trusted only by Express configuration. */
export function createPasswordResetLimit(
  limit: number,
  windowMs = 600_000,
  capacity = 10_000,
  now = Date.now,
): RequestHandler {
  const clients = new Map<string, { count: number; expires: number }>();
  return (request, response, next) => {
    const time = now();
    const key = request.ip ?? request.socket.remoteAddress ?? 'unknown';
    let client = clients.get(key);
    if (client && client.expires <= time) {
      clients.delete(key);
      client = undefined;
    }
    if (!client) {
      if (clients.size >= capacity)
        for (const [address, item] of clients)
          if (item.expires <= time) clients.delete(address);
      if (clients.size < capacity) {
        client = { count: 0, expires: time + windowMs };
        clients.set(key, client);
      }
    }
    if (!client || client.count >= limit) {
      response.setHeader(
        'Retry-After',
        String(
          Math.max(
            1,
            Math.ceil(((client?.expires ?? time + windowMs) - time) / 1000),
          ),
        ),
      );
      response.setHeader('Cache-Control', 'no-store');
      response
        .status(429)
        .json({
          message: 'Terlalu banyak permintaan pemulihan. Coba lagi nanti.',
        });
      return;
    }
    client.count++;
    response.setHeader('Cache-Control', 'no-store');
    next();
  };
}
