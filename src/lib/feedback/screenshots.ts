import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { ImageStorage } from '@/lib/images/storage';
import { FeedbackInputError } from './errors';

/** The most a stored (WebP) screenshot may take. */
export const MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024;
/** The most an upload may take: Safari can't encode WebP and sends PNG, often over 2 MB. */
export const MAX_SCREENSHOT_UPLOAD_BYTES = 8 * 1024 * 1024;
const ALLOWED_TYPES = ['image/png', 'image/webp'];
const ALLOWED_FORMATS = ['png', 'webp'];
/** Tried in order until the WebP fits: as captured, then at most 1920 then 1280 px wide at lower quality. */
const ENCODE_STEPS: ReadonlyArray<{ maxWidth: number | null; quality: number }> = [
  { maxWidth: null, quality: 80 },
  { maxWidth: 1920, quality: 70 },
  { maxWidth: 1280, quality: 60 },
];
const TOO_LARGE = 'The screenshot is too large (max 2 MB)';
const UPLOAD_TOO_LARGE = 'The screenshot is too large (max 8 MB)';

/**
 * Validates a feedback screenshot, re-encodes it to WebP (metadata dropped), shrinking it until it
 * fits in `maxStoredBytes`, and stores it. Returns the storage key.
 */
export async function storeFeedbackScreenshot(
  storage: ImageStorage,
  file: File,
  { maxStoredBytes = MAX_SCREENSHOT_BYTES }: { maxStoredBytes?: number } = {},
): Promise<string> {
  if (file.size > MAX_SCREENSHOT_UPLOAD_BYTES) throw new FeedbackInputError(UPLOAD_TOO_LARGE);
  if (!ALLOWED_TYPES.includes(file.type)) throw new FeedbackInputError('The screenshot must be a PNG or WebP image');
  const input = Buffer.from(await file.arrayBuffer());
  if (input.length > MAX_SCREENSHOT_UPLOAD_BYTES) throw new FeedbackInputError(UPLOAD_TOO_LARGE);
  let webp: Buffer | null = null;
  try {
    const meta = await sharp(input).metadata();
    if (!meta.format || !ALLOWED_FORMATS.includes(meta.format)) throw new Error('bad format');
    for (const step of ENCODE_STEPS) {
      const image = sharp(input);
      if (step.maxWidth !== null) image.resize({ width: step.maxWidth, withoutEnlargement: true });
      const out = await image.webp({ quality: step.quality }).toBuffer();
      if (out.length <= maxStoredBytes) {
        webp = out;
        break;
      }
    }
  } catch {
    throw new FeedbackInputError('The screenshot is not a valid image');
  }
  if (!webp) throw new FeedbackInputError(TOO_LARGE);
  const key = `feedback/${randomUUID()}.webp`;
  await storage.put(key, webp, 'image/webp');
  return key;
}
