import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { AppError } from './AppError.js';

export async function saveCatalogImage(bytes: Buffer, extension: string, root: string) {
  const name = randomUUID();
  const publishedDir = path.join(root, 'catalog-optimized');
  const originalDir = path.join(root, '.originals');
  let optimized: Buffer;
  try {
    const source = sharp(bytes, { animated: true, limitInputPixels: 20_000_000 });
    const metadata = await source.metadata();
    const expected = extension === '.jpg' ? 'jpeg' : extension.slice(1);
    if (metadata.format !== expected) throw new Error('Image format mismatch');
    optimized = await source.rotate().webp({ quality: 84 }).toBuffer();
  } catch {
    throw new AppError(400, 'File gambar rusak, terlalu besar, atau formatnya tidak sesuai.', 'VALIDATION_ERROR');
  }

  await mkdir(publishedDir, { recursive: true });
  const smaller = optimized.length < bytes.length;
  if (smaller) {
    await mkdir(originalDir, { recursive: true, mode: 0o700 });
    await writeFile(path.join(originalDir, name + extension), bytes, { flag: 'wx', mode: 0o600 });
  }

  const filename = name + (smaller ? '.webp' : extension);
  await writeFile(path.join(publishedDir, filename), smaller ? optimized : bytes, { flag: 'wx' });
  return 'catalog-optimized/' + filename;
}
