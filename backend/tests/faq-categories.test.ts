import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

const categoryModel = vi.hoisted(() => ({
  findCategories: vi.fn(),
  findCategoryById: vi.fn(),
  insertCategory: vi.fn(),
  updateCategoryById: vi.fn(),
  deleteCategoryById: vi.fn(),
  deleteResourceCategoryById: vi.fn(),
  listFaqCategoryNames: vi.fn(),
  countFaqsUsingCategory: vi.fn(),
  renameFaqCategory: vi.fn(),
}));
const faqModel = vi.hoisted(() => ({
  listFaqs: vi.fn(),
  findFaq: vi.fn(),
  insertFaq: vi.fn(),
  updateFaqById: vi.fn(),
  deleteFaqById: vi.fn(),
  findFaqViewCount: vi.fn(),
  incrementFaqView: vi.fn(),
}));
vi.mock('../src/modules/catalog/category.model.js', () => categoryModel);
vi.mock('../src/repositories/faq.repository.js', () => faqModel);
vi.mock('../src/modules/auth/user.model.js', () => ({
  isTokenRevoked: vi.fn().mockResolvedValue(false),
}));

import { createApp } from '../src/app.js';
import { createAccessToken } from '../src/lib/jwt.js';
import * as faqService from '../src/services/faq.service.js';

const app = createApp();
const adminToken = createAccessToken({ id: 1, email: 'a@e.com', role: 'admin' } as never);
const auth = (method: 'get' | 'post' | 'patch' | 'delete', path: string) =>
  request(app)[method](path).set('Authorization', `Bearer ${adminToken}`);

beforeEach(() => {
  Object.values(categoryModel).forEach((m) => (m as ReturnType<typeof vi.fn>).mockReset());
  Object.values(faqModel).forEach((m) => (m as ReturnType<typeof vi.fn>).mockReset());
  categoryModel.findCategories.mockResolvedValue([]);
  categoryModel.listFaqCategoryNames.mockResolvedValue(['Jadwal', 'Layanan', 'Pembayaran']);
  categoryModel.countFaqsUsingCategory.mockResolvedValue(0);
  categoryModel.updateCategoryById.mockResolvedValue({ id: '9', name: 'Teknis Lanjutan', resource: 'faqs' });
  categoryModel.deleteCategoryById.mockResolvedValue(true);
  faqModel.insertFaq.mockResolvedValue(1);
  faqModel.findFaq.mockResolvedValue({ id: 1, category: 'Jadwal', viewCount: 0, question: 'Q', answer: 'A', published: true, updatedAt: new Date('2026-01-01T00:00:00.000Z') });
  faqModel.updateFaqById.mockResolvedValue(true);
});

describe('categories are separated per resource', () => {
  it('lists FAQ categories only', async () => {
    await auth('get', '/api/categories?resource=faqs');
    expect(categoryModel.findCategories).toHaveBeenCalledWith(false, 'faqs');
  });

  it('lists service categories only', async () => {
    await auth('get', '/api/categories?resource=services');
    expect(categoryModel.findCategories).toHaveBeenCalledWith(false, 'services');
  });

  it('stores a new category with its resource', async () => {
    categoryModel.insertCategory.mockResolvedValue({ id: '9', name: 'Teknis', resource: 'faqs' });
    const response = await auth('post', '/api/categories').send({ name: 'Teknis', resource: 'faqs' });
    expect(response.status).toBe(201);
    expect(categoryModel.insertCategory).toHaveBeenCalledWith(expect.anything(), 'faqs');
  });
});

describe('FAQ category validation', () => {
  it('preserves DTO mapping and autocommit readback without category lookup for persistence calls', async () => {
    const data = await faqService.insertFaq({ category: 'Internal', question: '', answer: '', published: false });
    expect(categoryModel.listFaqCategoryNames).not.toHaveBeenCalled();
    expect(faqModel.insertFaq).toHaveBeenCalledWith({ category: 'Internal', question: '', answer: '', published: false });
    expect(faqModel.findFaq).toHaveBeenCalledWith(1);
    expect(data).toEqual({ id: '1', category: 'Jadwal', viewCount: 0, question: 'Q', answer: 'A', published: true, updatedAt: '2026-01-01T00:00:00.000Z' });
    faqModel.findFaq.mockResolvedValue(null);
    await expect(faqService.insertFaq({ category: 'Internal', question: 'Q', answer: 'A', published: true })).rejects.toThrow('FAQ gagal dibaca setelah dibuat');
  });

  it('keeps empty persistence update separate from HTTP requireChanges', async () => {
    await faqService.updateFaqById(1, {});
    expect(faqModel.updateFaqById).toHaveBeenCalledWith(1, {});
    expect(categoryModel.listFaqCategoryNames).not.toHaveBeenCalled();
    faqModel.updateFaqById.mockClear();
    const response = await auth('patch', '/api/faqs/1').send({});
    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Tidak ada data yang diperbarui.');
    expect(faqModel.updateFaqById).not.toHaveBeenCalled();
  });

  it('validates category then question then answer then boolean before missing-row 404', async () => {
    faqModel.updateFaqById.mockResolvedValue(false);
    for (const [body, field] of [
      [{ category: 'Rumah', question: '', answer: '', published: 'yes' }, 'category'],
      [{ question: 'x'.repeat(256), answer: '', published: 'yes' }, 'question'],
      [{ answer: 'x'.repeat(3001), published: 'yes' }, 'answer'],
      [{ published: 'yes' }, 'published'],
    ] as const) {
      const response = await auth('patch', '/api/faqs/999').send(body);
      expect(response.status).toBe(400);
      expect(Object.keys(response.body.errors)).toEqual([field]);
    }
    expect(faqModel.updateFaqById).not.toHaveBeenCalled();
    const missing = await auth('patch', '/api/faqs/999').send({ answer: 'A' });
    expect(missing.status).toBe(404);
    expect(missing.body.message).toBe('FAQ tidak ditemukan.');
  });

  it('trims HTTP text, defaults published, accepts exact length limits', async () => {
    const response = await auth('post', '/api/faqs').send({ category: ' Jadwal ', question: ` ${'Q'.repeat(255)} `, answer: 'A'.repeat(3000) });
    expect(response.status).toBe(201);
    expect(faqModel.insertFaq).toHaveBeenCalledWith({ category: 'Jadwal', question: 'Q'.repeat(255), answer: 'A'.repeat(3000), published: true });
  });

  it('keeps missing view distinct from zero and reads only after successful increment', async () => {
    faqModel.incrementFaqView.mockResolvedValue(false);
    expect(await faqService.incrementFaqView(9)).toBeNull();
    expect(faqModel.findFaqViewCount).not.toHaveBeenCalled();
    faqModel.incrementFaqView.mockResolvedValue(true);
    faqModel.findFaqViewCount.mockResolvedValue(0);
    expect(await faqService.recordFaqView(9)).toBe(0);
    faqModel.findFaqViewCount.mockResolvedValue(null);
    expect(await faqService.incrementFaqView(9)).toBe(0);
    faqModel.incrementFaqView.mockResolvedValue(false);
    await expect(faqService.recordFaqView(9)).rejects.toThrow('FAQ tidak ditemukan.');
  });

  it('accepts a category that exists for FAQs', async () => {
    const response = await auth('post', '/api/faqs').send({
      category: 'Jadwal',
      question: 'Q',
      answer: 'A',
      published: true,
    });
    expect(response.status).toBe(201);
  });

  it('rejects a category that is not a FAQ category', async () => {
    const response = await auth('post', '/api/faqs').send({
      category: 'Rumah',
      question: 'Q',
      answer: 'A',
      published: true,
    });
    expect(response.status).toBe(400);
    expect(response.body.errors.category).toContain('Jadwal');
    expect(faqModel.insertFaq).not.toHaveBeenCalled();
  });
});

describe('FAQ category rename and delete', () => {
  it('keeps FAQs in sync when the category is renamed', async () => {
    categoryModel.findCategoryById.mockResolvedValue({ id: '9', name: 'Teknis', resource: 'faqs' });
    const response = await auth('patch', '/api/categories/9').send({
      name: 'Teknis Lanjutan',
      resource: 'faqs',
    });
    expect(response.status).toBe(200);
    expect(categoryModel.renameFaqCategory).toHaveBeenCalledWith('Teknis', 'Teknis Lanjutan');
  });

  it('refuses to delete a FAQ category that is still used', async () => {
    categoryModel.findCategoryById.mockResolvedValue({ id: '9', name: 'Teknis', resource: 'faqs' });
    categoryModel.countFaqsUsingCategory.mockResolvedValue(2);
    const response = await auth('delete', '/api/categories/9');
    expect(response.status).toBe(409);
    expect(response.body.message).toContain('2 FAQ');
    expect(categoryModel.deleteCategoryById).not.toHaveBeenCalled();
  });

  it('deletes an unused FAQ category even without the resource parameter', async () => {
    categoryModel.findCategoryById.mockResolvedValue({ id: '9', name: 'Teknis', resource: 'faqs' });
    const response = await auth('delete', '/api/categories/9');
    expect(response.status).toBe(200);
    expect(categoryModel.deleteCategoryById).toHaveBeenCalledWith(9);
  });

  it('does not rename FAQs for a service category', async () => {
    categoryModel.findCategoryById.mockResolvedValue({ id: '5', name: 'Gudang', resource: 'services' });
    await auth('patch', '/api/categories/5').send({ name: 'Gudang Baru', resource: 'services' });
    expect(categoryModel.renameFaqCategory).not.toHaveBeenCalled();
  });
});
