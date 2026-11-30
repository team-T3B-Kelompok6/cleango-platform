import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { saveCatalogImage } from '../src/lib/catalog-image.js';

it('keeps the original and publishes a smaller, versioned WebP at full dimensions', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'cleango-image-'));
  try {
    const original = await sharp({
      create: { width: 1024, height: 700, channels: 3, background: '#00685f' },
    }).png({ compressionLevel: 0 }).toBuffer().then((bytes) =>
      sharp(bytes).png({ compressionLevel: 1 }).toBuffer(),
    );
    const first = await saveCatalogImage(original, '.png', folder);
    const second = await saveCatalogImage(original, '.png', folder);
    expect(first).toMatch(/^catalog-optimized\/.*\.webp$/);
    expect(second).not.toBe(first);
    const stored = await readFile(path.join(folder, first));
    expect(stored.length).toBeLessThan(original.length);
    expect(await sharp(stored).metadata()).toMatchObject({ width: 1024, height: 700, format: 'webp' });
    expect(await readFile(path.join(folder, '.originals', path.basename(first, '.webp') + '.png'))).toEqual(original);
    await expect(saveCatalogImage(Buffer.from('invalid'), '.png', folder)).rejects.toMatchObject({ statusCode: 400 });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
