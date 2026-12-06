import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { extractPhotoLocation } from './photo-location';

const gpsSpy = vi.hoisted(() => vi.fn());
vi.mock('exifr', async (orig) => {
  const mod = (await orig()) as { default: { gps: (b: Buffer) => Promise<unknown> } };
  gpsSpy.mockImplementation((...args: [Buffer]) => mod.default.gps(...args));
  return { default: { gps: gpsSpy } };
});

type Gps = { latRef: string; lat: string; lonRef: string; lon: string };

async function jpeg(gps?: Gps): Promise<Buffer> {
  let img = sharp({ create: { width: 8, height: 8, channels: 3, background: '#888' } }).jpeg();
  if (gps) {
    img = img.withExif({
      IFD3: {
        GPSLatitudeRef: gps.latRef,
        GPSLatitude: gps.lat,
        GPSLongitudeRef: gps.lonRef,
        GPSLongitude: gps.lon,
      },
    });
  }
  return img.toBuffer();
}

const onLand: Gps = { latRef: 'N', lat: '57/1 37/1 22/1', lonRef: 'E', lon: '14/1 55/1 39/1' };

describe('extractPhotoLocation', () => {
  it('reads GPS on the land', async () => {
    const loc = await extractPhotoLocation(await jpeg(onLand));
    expect(loc).not.toBeNull();
    expect(loc!.lat).toBeCloseTo(57.6228, 3);
    expect(loc!.lon).toBeCloseTo(14.9275, 3);
  });

  it('returns null for a position elsewhere (Stockholm)', async () => {
    const buf = await jpeg({ latRef: 'N', lat: '59/1 19/1 46/1', lonRef: 'E', lon: '18/1 4/1 7/1' });
    expect(await extractPhotoLocation(buf)).toBeNull();
  });

  it('applies S/W refs as negative (mirrored on-land point is outside)', async () => {
    expect(await extractPhotoLocation(await jpeg({ ...onLand, latRef: 'S' }))).toBeNull();
    expect(await extractPhotoLocation(await jpeg({ ...onLand, lonRef: 'W' }))).toBeNull();
  });

  it('returns null for null island and out-of-range values', async () => {
    expect(await extractPhotoLocation(await jpeg({ latRef: 'N', lat: '0/1 0/1 0/1', lonRef: 'E', lon: '0/1 0/1 0/1' }))).toBeNull();
    expect(await extractPhotoLocation(await jpeg({ latRef: 'N', lat: '95/1 0/1 0/1', lonRef: 'E', lon: '14/1 55/1 39/1' }))).toBeNull();
  });

  it('returns null without GPS', async () => {
    expect(await extractPhotoLocation(await jpeg())).toBeNull();
  });

  it('returns null for truncated EXIF without throwing', async () => {
    const full = await jpeg(onLand);
    const cut = full.subarray(0, 60);
    await expect(extractPhotoLocation(cut)).resolves.toBeNull();
    for (const n of [2, 4, 20, 40, 100]) {
      await expect(extractPhotoLocation(full.subarray(0, Math.min(n, full.length - 1)))).resolves.toBeDefined();
    }
  });

  it('returns null for non-image and empty buffers', async () => {
    expect(await extractPhotoLocation(Buffer.from('not an image at all'))).toBeNull();
    expect(await extractPhotoLocation(Buffer.alloc(0))).toBeNull();
  });

  it('does not throw on the HEIC fixture', async () => {
    const heic = readFileSync(join(__dirname, '../../images/fixtures/two-tone.heic'));
    const loc = await extractPhotoLocation(heic);
    expect(loc).toBeNull(); // fixture carries no GPS
  });

  it('has no side effects: the input buffer is not modified', async () => {
    const buf = await jpeg(onLand);
    const copy = Buffer.from(buf);
    await extractPhotoLocation(buf);
    expect(buf.equals(copy)).toBe(true);
  });

  it('passes only the raw buffer to exifr', async () => {
    const spy = gpsSpy;
    spy.mockClear();
    const buf = await jpeg(onLand);
    await extractPhotoLocation(buf);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]).toHaveLength(1);
    expect(spy.mock.calls[0][0]).toBe(buf);
  });
});
