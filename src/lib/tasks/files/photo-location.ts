import exifr from 'exifr';
import { isInsideSite } from '@/lib/map/geometry';

export type PhotoLocation = { lat: number; lon: number };

/**
 * Reads ONLY the GPS position from the original image bytes (JPEG/HEIC).
 * Never throws. Returns null when there is no usable position or when it lies
 * outside the site box (a photo taken elsewhere must keep no position).
 */
export async function extractPhotoLocation(original: Buffer): Promise<PhotoLocation | null> {
  try {
    if (!original || original.length === 0) return null;
    const gps = await exifr.gps(original);
    if (!gps) return null;
    const { latitude: lat, longitude: lon } = gps as { latitude: unknown; longitude: unknown };
    if (typeof lat !== 'number' || typeof lon !== 'number') return null;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
    if (lat === 0 && lon === 0) return null;
    if (!isInsideSite(lon, lat)) return null;
    return { lat, lon };
  } catch {
    return null;
  }
}
