// Upload classification. SECURITY: decides whether the browser may render a
// stored file inline. The client-declared type is never used. Only bytes that
// sniff as a known safe type can be inline; extension-derived types are used
// solely to pick a nicer download type and are always `attachment`.

export type Classification = {
  storedType: string
  disposition: 'inline' | 'attachment'
  isImage: boolean
}

const OCTET = 'application/octet-stream'

const EXT_TYPES: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
  zip: 'application/zip',
  csv: 'text/csv',
  txt: 'text/plain',
  dwg: 'application/acad',
}

const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1'])

const ascii = (b: Buffer, start: number, end: number) => b.subarray(start, end).toString('latin1')

function sniffSafe(b: Buffer): { type: string; image: boolean } | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return { type: 'image/png', image: true }
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { type: 'image/jpeg', image: true }
  if (b.length >= 6 && (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a'))
    return { type: 'image/gif', image: true }
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP')
    return { type: 'image/webp', image: true }
  if (b.length >= 12 && ascii(b, 4, 8) === 'ftyp') {
    const brand = ascii(b, 8, 12)
    if (brand === 'avif' || brand === 'avis') return { type: 'image/avif', image: true }
    if (HEIF_BRANDS.has(brand)) return { type: 'image/heic', image: true }
  }
  if (b.length >= 5 && ascii(b, 0, 5) === '%PDF-') return { type: 'application/pdf', image: false }
  return null
}

function looksLikeMarkup(b: Buffer): boolean {
  let s = b.subarray(0, 1024).toString('utf8')
  s = s.replace(/^﻿/, '').replace(/^[\s\u0000]+/, '').toLowerCase()
  return ['<!doctype html', '<html', '<svg', '<?xml', '<!--', '<script', '<body', '<head'].some((p) => s.startsWith(p))
}

export function classifyUpload(i: { name: string; bytes: Buffer; declaredType: string }): Classification {
  const safe = sniffSafe(i.bytes)
  if (safe) return { storedType: safe.type, disposition: 'inline', isImage: safe.image }

  const attachment = (storedType: string): Classification => ({ storedType, disposition: 'attachment', isImage: false })

  if (looksLikeMarkup(i.bytes)) return attachment(OCTET)

  const dot = i.name.lastIndexOf('.')
  const ext = dot >= 0 ? i.name.slice(dot + 1).trim().toLowerCase() : ''
  return attachment(EXT_TYPES[ext] ?? OCTET)
}

/** The file route must emit `filename*=UTF-8''${encodeURIComponent(name)}` with an ASCII `filename=` fallback. */
export function safeDownloadName(name: string): string {
  const cleaned = name
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029"\/\\]/g, '')
    // drop lone surrogates so encodeURIComponent can never throw
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
    .trim()
  // cap by code points, not UTF-16 units, so a surrogate pair is never split
  const capped = Array.from(cleaned).slice(0, 120).join('').trim()
  return capped === '' ? 'file' : capped
}

/**
 * The download name for a stored file. Images are re-encoded to WebP (R3), so their name gets a `.webp` extension
 * (replacing the original one, or appended when there is none); other files keep their sanitised original name.
 */
export function servedDownloadName(originalName: string, storedType: string): string {
  const safe = safeDownloadName(originalName)
  if (storedType !== 'image/webp') return safe
  const dot = safe.lastIndexOf('.')
  const base = dot > 0 ? safe.slice(0, dot) : safe
  return `${Array.from(base).slice(0, 115).join('').trim() || 'file'}.webp`
}
