const EXTRA: Record<string, string> = { æ: 'ae', ø: 'o', ß: 'ss', œ: 'oe', đ: 'd', ł: 'l' };

/** ASCII `[a-z0-9-]` slug; never empty (falls back to 'item'). */
export function slugify(title: string): string {
  const mapped = title.toLowerCase().replace(/[æøßœđł]/g, (c) => EXTRA[c]);
  const slug = mapped
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'item';
}

/** Spellings a URL segment may arrive in: raw, percent-decoded, and the ASCII form. */
export function slugCandidates(raw: string): string[] {
  const out = [raw];
  try {
    out.push(decodeURIComponent(raw));
  } catch {
    // malformed escape: keep raw only
  }
  out.push(slugify(out[out.length - 1]));
  return [...new Set(out)];
}
