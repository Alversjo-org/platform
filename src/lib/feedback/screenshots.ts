import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { ImageStorage } from '@/lib/images/storage';
import { FeedbackInputError } from './errors';

export const MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024;
const ALLOWED_TYPES = ['image/png', 'image/webp'];
const ALLOWED_FORMATS = ['png', 'webp'];

/** Validates a feedback screenshot, re-encodes it to WebP (metadata dropped) and stores it. Returns the storage key. */
export async function storeFeedbackScreenshot(storage: ImageStorage, file: File): Promise<string> {
  if (file.size > MAX_SCREENSHOT_BYTES) throw new FeedbackInputError('The screenshot is too large (max 2 MB)');
  if (!ALLOWED_TYPES.includes(file.type)) throw new FeedbackInputError('The screenshot must be a PNG or WebP image');
  const input = Buffer.from(await file.arrayBuffer());
  if (input.length > MAX_SCREENSHOT_BYTES) throw new FeedbackInputError('The screenshot is too large (max 2 MB)');
  let webp: Buffer;
  try {
    const meta = await sharp(input).metadata();
    if (!meta.format || !ALLOWED_FORMATS.includes(meta.format)) throw new Error('bad format');
    webp = await sharp(input).webp({ quality: 80 }).toBuffer();
  } catch {
    throw new FeedbackInputError('The screenshot is not a valid image');
  }
  const key = `feedback/${randomUUID()}.webp`;
  await storage.put(key, webp, 'image/webp');
  return key;
}
