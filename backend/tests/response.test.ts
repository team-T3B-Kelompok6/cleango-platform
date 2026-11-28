import { describe, expect, it, vi } from 'vitest';
import type { Response } from 'express';
import { sendData, sendMessage } from '../src/lib/response.js';

function mockResponse(): Response {
  const statusFn = vi.fn().mockReturnThis();
  const jsonFn = vi.fn().mockReturnThis();
  return { status: statusFn, json: jsonFn } as unknown as Response;
}

describe('sendData', () => {
  it('default status 200, data, tanpa message/meta', () => {
    const res = mockResponse();
    sendData(res, { id: 1 });
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ data: { id: 1 } });
  });

  it('status custom, message, dan meta disertakan', () => {
    const res = mockResponse();
    sendData(res, [], { status: 201, message: 'ok', meta: { unread: 3 } });
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({ data: [], message: 'ok', meta: { unread: 3 } });
  });

  it('data null tetap null (tidak dihapus)', () => {
    const res = mockResponse();
    sendData(res, null);
    expect(res.json).toHaveBeenCalledWith({ data: null });
  });

  it('message kosong string tetap disertakan, undefined dihilangkan', () => {
    const res = mockResponse();
    sendData(res, {}, { message: '' });
    expect(res.json).toHaveBeenCalledWith({ data: {}, message: '' });
  });

  it('explicit undefined via Reflect.set: message dan meta tidak ada', () => {
    const res = mockResponse();
    const options: { status?: number; message?: string; meta?: Record<string, unknown> } = {};
    Reflect.set(options, 'message', undefined);
    Reflect.set(options, 'meta', undefined);
    sendData(res, { id: 1 }, options);
    expect(res.json).toHaveBeenCalledWith({ data: { id: 1 } });
  });
});

describe('sendMessage', () => {
  it('default 200, hanya message, tanpa data/meta', () => {
    const res = mockResponse();
    sendMessage(res, 'Notifikasi ditandai sudah dibaca.');
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ message: 'Notifikasi ditandai sudah dibaca.' });
  });

  it('status custom', () => {
    const res = mockResponse();
    sendMessage(res, 'pesan', 201);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({ message: 'pesan' });
  });
});
