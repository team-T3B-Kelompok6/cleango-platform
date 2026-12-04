import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  REVIEW_EDIT_WINDOW_MS,
  REVIEW_WINDOW_DAYS,
  withinEditWindow,
  withinWindow,
} from '../src/services/review.service.js';

const DAY_MS = 86_400_000;
const BASE_TIME = Date.parse('2026-06-01T12:00:00Z');

describe('review window boundaries', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(BASE_TIME);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('withinWindow (buat ulasan, 7 hari sejak booking selesai)', () => {
    it('memakai jendela 7 hari', () => {
      expect(REVIEW_WINDOW_DAYS).toBe(7);
    });

    it('mengembalikan false bila completedAt null', () => {
      expect(withinWindow(null)).toBe(false);
    });

    it('mengembalikan true tepat pada batas 7 hari', () => {
      const completedAt = new Date(BASE_TIME - 7 * DAY_MS);
      expect(withinWindow(completedAt)).toBe(true);
    });

    it('mengembalikan true 1ms sebelum batas 7 hari', () => {
      const completedAt = new Date(BASE_TIME - 7 * DAY_MS + 1);
      expect(withinWindow(completedAt)).toBe(true);
    });

    it('mengembalikan false 1ms setelah batas 7 hari', () => {
      const completedAt = new Date(BASE_TIME - 7 * DAY_MS - 1);
      expect(withinWindow(completedAt)).toBe(false);
    });

    it('mengembalikan false untuk completedAt di masa depan', () => {
      const completedAt = new Date(BASE_TIME + DAY_MS);
      expect(withinWindow(completedAt)).toBe(false);
    });

    it('mengembalikan false untuk completedAt tidak valid', () => {
      expect(withinWindow(new Date(Number.NaN))).toBe(false);
    });
  });

  describe('withinEditWindow (edit teks/foto, 24 jam sejak ulasan dibuat)', () => {
    it('memakai jendela 24 jam', () => {
      expect(REVIEW_EDIT_WINDOW_MS).toBe(DAY_MS);
    });

    it('mengembalikan false bila createdAt null', () => {
      expect(withinEditWindow(null)).toBe(false);
    });

    it('mengembalikan true tepat pada batas 24 jam', () => {
      const createdAt = new Date(BASE_TIME - DAY_MS);
      expect(withinEditWindow(createdAt)).toBe(true);
    });

    it('mengembalikan true 1ms sebelum batas 24 jam', () => {
      const createdAt = new Date(BASE_TIME - DAY_MS + 1);
      expect(withinEditWindow(createdAt)).toBe(true);
    });

    it('mengembalikan false 1ms setelah batas 24 jam', () => {
      const createdAt = new Date(BASE_TIME - DAY_MS - 1);
      expect(withinEditWindow(createdAt)).toBe(false);
    });

    it('mengembalikan false untuk ulasan berumur 7 hari', () => {
      const createdAt = new Date(BASE_TIME - 7 * DAY_MS);
      expect(withinEditWindow(createdAt)).toBe(false);
    });

    it('mengembalikan false untuk createdAt di masa depan', () => {
      const createdAt = new Date(BASE_TIME + DAY_MS);
      expect(withinEditWindow(createdAt)).toBe(false);
    });

    it('mengembalikan false untuk createdAt tidak valid', () => {
      expect(withinEditWindow(new Date(Number.NaN))).toBe(false);
    });
  });
});
