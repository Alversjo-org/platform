import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalImageStorage, isServableImageKey } from '@/lib/images/storage';
import { FeedbackInputError } from './errors';
import { storeFeedbackScreenshot } from './screenshots';

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true }))); });
async function storage() {
  const dir = await mkdtemp(join(tmpdir(), 'fb-shot-'));
  dirs.push(dir);
  return new LocalImageStorage(dir);
}
const png = () => sharp({ create: { width: 10, height: 10, channels: 3, background: '#a33' } }).png().toBuffer();
const fileOf = (data: BlobPart, name: string, type: string) => new File([data], name, { type });

describe('storeFeedbackScreenshot', () => {
  it('re-encodes a PNG to WebP under feedback/', async () => {
    const s = await storage();
    const key = await storeFeedbackScreenshot(s, fileOf(new Uint8Array(await png()), 'a.png', 'image/png'));
    expect(key).toMatch(/^feedback\/[0-9a-f-]+\.webp$/);
    const stored = await s.get(key);
    expect((await sharp(stored!.buffer).metadata()).format).toBe('webp');
  });

  it('rejects a text file claiming to be a PNG', async () => {
    await expect(storeFeedbackScreenshot(await storage(), fileOf('hello', 'x.png', 'image/png'))).rejects.toBeInstanceOf(FeedbackInputError);
  });

  it('rejects files over 2 MB', async () => {
    const big = new Uint8Array(2 * 1024 * 1024 + 1);
    await expect(storeFeedbackScreenshot(await storage(), fileOf(big, 'x.png', 'image/png'))).rejects.toBeInstanceOf(FeedbackInputError);
  });

  it('rejects SVG', async () => {
    await expect(storeFeedbackScreenshot(await storage(), fileOf('<svg/>', 'x.svg', 'image/svg+xml'))).rejects.toBeInstanceOf(FeedbackInputError);
  });

  it('does not make feedback keys servable through /images', () => {
    expect(isServableImageKey(['feedback', 'a.webp'])).toBe(false);
  });
});
