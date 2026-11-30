import { Router, type RequestHandler } from 'express';
import { checkSharedRateLimit, sharedRateLimitsEnabled } from '../../lib/shared-rate-limit.js';
import { authenticate } from '../../middleware/auth.middleware.js';
import { chat, suggestions } from './chatbot.controller.js';

export const customerChatbotRouter = Router();
customerChatbotRouter.get(
  '/suggestions',
  (request, response, next) => {
    if (request.header('authorization')) authenticate(request, response, next);
    else next();
  },
  suggestions,
);
const authenticateIfSupplied: RequestHandler = (request, response, next) => {
  if (request.header('authorization')) authenticate(request, response, next);
  else next();
};
const limits = new Map<string, { count: number; until: number }>();
customerChatbotRouter.post(
  '/',
  async (request, response, next) => {
    const key = request.ip ?? 'unknown';
    if (sharedRateLimitsEnabled()) {
      try {
        const result = await checkSharedRateLimit('chatbot', key, 10, 60_000);
        if (result.allowed) {
          next();
        } else {
          response.setHeader('Retry-After', String(result.retryAfterSeconds));
          response.status(429).json({
            message: 'Terlalu banyak pesan. Tunggu sebentar lalu coba lagi.',
          });
        }
      } catch {
        response.status(503).json({ message: 'Chat sedang sibuk. Coba lagi sebentar.' });
      }
      return;
    }
    const now = Date.now();
    if (limits.size >= 5000)
      for (const [key, item] of limits)
        if (item.until <= now) limits.delete(key);
    const entry = limits.get(key);
    if (entry && entry.until > now) {
      if (entry.count >= 10) {
        response.setHeader(
          'Retry-After',
          Math.ceil((entry.until - now) / 1000),
        );
        response.status(429).json({
          message: 'Terlalu banyak pesan. Tunggu sebentar lalu coba lagi.',
        });
        return;
      }
      entry.count++;
    } else {
      if (limits.size >= 5000) {
        response
          .status(503)
          .json({ message: 'Chat sedang sibuk. Coba lagi sebentar.' });
        return;
      }
      limits.set(key, { count: 1, until: now + 60_000 });
    }
    // Public knowledge is available to guests; supplied tokens must still be valid.
    next();
  },
  authenticateIfSupplied,
  chat,
);
