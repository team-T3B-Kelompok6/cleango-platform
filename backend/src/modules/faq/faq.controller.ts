import type { NextFunction, Request, Response } from 'express';
import * as service from '../../services/faq.service.js';
import { positiveId } from '../../utils/resource-validation.js';

export async function getFaqs(
  _request: Request, response: Response, next: NextFunction,
): Promise<void> {
  try {
    response.status(200).json({ data: await service.listFaqs() });
  } catch (error) { next(error); }
}

export async function getFaq(
  request: Request, response: Response, next: NextFunction,
): Promise<void> {
  try {
    const data = await service.getFaq(positiveId(request.params.id, 'ID FAQ'));
    response.status(200).json({ data });
  } catch (error) { next(error); }
}

export async function createFaq(
  request: Request, response: Response, next: NextFunction,
): Promise<void> {
  try {
    const data = await service.createFaq(request.body);
    response.status(201).json({ message: 'FAQ berhasil dibuat.', data });
  } catch (error) { next(error); }
}

export async function updateFaq(
  request: Request, response: Response, next: NextFunction,
): Promise<void> {
  try {
    const data = await service.updateFaq(
      positiveId(request.params.id, 'ID FAQ'), request.body,
    );
    response.status(200).json({ message: 'FAQ berhasil diperbarui.', data });
  } catch (error) { next(error); }
}

export async function deleteFaq(
  request: Request, response: Response, next: NextFunction,
): Promise<void> {
  try {
    await service.deleteFaq(positiveId(request.params.id, 'ID FAQ'));
    response.status(200).json({ message: 'FAQ berhasil dihapus.' });
  } catch (error) { next(error); }
}
