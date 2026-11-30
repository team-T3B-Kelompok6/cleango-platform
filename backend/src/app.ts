import cors from 'cors';
import express from 'express';
import { getEnv } from './config/env.js';
import { requestLogger } from './lib/logger.js';
import { globalErrorHandler, notFoundHandler } from './middleware/error.middleware.js';
import { apiRouter } from './routes/index.js';
import { UPLOAD_DIR } from './lib/image-storage.js';
import { postMidtransWebhook } from './modules/payment/payment.controller.js';
import { customerPhotoRouter } from './modules/chatbot/photo.routes.js';

export function createApp() {
  const app = express();
  const env = getEnv();
  if (process.env.CLEANGO_TRUST_PROXY === '1') app.set('trust proxy', 1);

  app.use(cors({ origin: env.FRONTEND_ORIGIN }));
  app.post(
    '/api/payments/webhook/midtrans',
    express.json({ limit: '100kb' }),
    postMidtransWebhook,
  );
  // Keep raw photo bytes out of the JSON parser and request logger.
  app.use('/api/customer/chat/analyze-image', customerPhotoRouter);
  app.use(express.json({ limit: '1mb' }));
  app.use(requestLogger);
  app.get('/health', (_request, response) => response.status(200).json({ message: 'CleanGo API sehat' }));
  app.use(
    `/${UPLOAD_DIR}`,
    express.static(UPLOAD_DIR, { fallthrough: false, index: false, maxAge: '7d' }),
  );
  app.use('/api', apiRouter);
  app.use(notFoundHandler);
  app.use(globalErrorHandler);
  return app;
}
