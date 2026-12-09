import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalImageStorage, isServableImageKey } from '@/lib/images/storage';
import { FeedbackInputError } from './errors';
import { MAX_SCREENSHOT_BYTES, MAX_SCREENSHOT_UPLOAD_BYTES, storeFeedbackScreenshot } from './screenshots';

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true }))); });
async function storage() {
  const dir = await mkdtemp(join(tmpdir(), 'fb-shot-'));
  dirs.push(dir);
  return new LocalImageStorage(dir);
}
const png = () => sharp({ create: { width: 10, height: 10, channels: 3, background: '#a33' } }).png().toBuffer();
const fileOf = (data: BlobPart, name: string, type: string) => new File([data], name, { type });
/** Random pixels: a PNG of about 6.8 MB that WebP can't shrink much (like a Safari capture of a photo-heavy page). */
const noisyPng = (w = 1500, h = 1500) => sharp(randomBytes(w * h * 3), { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();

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

  it('accepts a PNG upload over 2 MB (Safari has no WebP encoder) and stores at most 2 MB of WebP', async () => {
    const s = await storage();
    const input = await noisyPng();
    expect(input.length).toBeGreaterThan(MAX_SCREENSHOT_BYTES);
    const key = await storeFeedbackScreenshot(s, fileOf(new Uint8Array(input), 'a.png', 'image/png'));
    const stored = (await s.get(key))!.buffer;
    expect(stored.length).toBeLessThanOrEqual(MAX_SCREENSHOT_BYTES);
    expect((await sharp(stored).metadata()).format).toBe('webp');
  }, 30_000);

  it('downscales and lowers the quality when the WebP is still too large', async () => {
    const s = await storage();
    const key = await storeFeedbackScreenshot(s, fileOf(new Uint8Array(await noisyPng()), 'a.png', 'image/png'), { maxStoredBytes: 1_000_000 });
    const stored = (await s.get(key))!.buffer;
    expect(stored.length).toBeLessThanOrEqual(1_000_000);
    expect((await sharp(stored).metadata()).width).toBeLessThan(1500);
  }, 30_000);

  it('shrinks a capture wider than 1920 px when it is too large', async () => {
    const s = await storage();
    const key = await storeFeedbackScreenshot(s, fileOf(new Uint8Array(await noisyPng(2400, 900)), 'a.png', 'image/png'), { maxStoredBytes: 1_300_000 });
    expect((await sharp((await s.get(key))!.buffer).metadata()).width).toBeLessThanOrEqual(1920);
  }, 30_000);

  it('rejects the image when even the smallest step is too large, and stores nothing', async () => {
    const s = await storage();
    const err = await storeFeedbackScreenshot(s, fileOf(new Uint8Array(await noisyPng()), 'a.png', 'image/png'), { maxStoredBytes: 50_000 })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FeedbackInputError);
    expect((err as Error).message).toBe('The screenshot is too large (max 2 MB)');
  }, 30_000);

  it('rejects uploads over 8 MB before decoding', async () => {
    const big = new Uint8Array(MAX_SCREENSHOT_UPLOAD_BYTES + 1);
    const err = await storeFeedbackScreenshot(await storage(), fileOf(big, 'x.png', 'image/png')).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FeedbackInputError);
    expect((err as Error).message).toBe('The screenshot is too large (max 8 MB)');
  });

  it('rejects SVG', async () => {
    await expect(storeFeedbackScreenshot(await storage(), fileOf('<svg/>', 'x.svg', 'image/svg+xml'))).rejects.toBeInstanceOf(FeedbackInputError);
  });

  it('does not make feedback keys servable through /images', () => {
    expect(isServableImageKey(['feedback', 'a.webp'])).toBe(false);
  });
});
