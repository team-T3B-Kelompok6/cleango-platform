import type { NextFunction, Request, Response } from 'express';
import { recordFaqView as recordView, listPublishedFaqs } from '../../../services/faq.service.js';
import { positiveId } from '../../../utils/resource-validation.js';

export async function getPublishedFaqs(
  _request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    response.status(200).json({ data: await listPublishedFaqs() });
  } catch (error) {
    next(error);
  }
}

/** Records one read of a FAQ (drives the "popular questions" ranking). */
export async function recordFaqView(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const viewCount = await recordView(
      positiveId(request.params.id, 'ID FAQ'),
    );
    response.status(200).json({ data: { id: String(request.params.id), viewCount } });
  } catch (error) {
    next(error);
  }
}
