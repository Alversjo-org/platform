/** The longest page path feedback stores or looks pins up for. */
export const PAGE_PATH_MAX = 500;

/**
 * The one form a page path is stored and looked up in: same-site ("/…", never "//host" or
 * "/\host"), without query or hash, percent-escapes decoded with `decodeURI` so the browser's
 * `/events/alversj%C3%B6-fest` and Next's `/events/alversjö-fest` are the same page. Escapes of
 * reserved characters (`%2F`, `%3F`, …) and malformed escapes are left as they are. Null when
 * the path isn't one (relative, another site, control characters, too long).
 */
export function normalizePagePath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let path = raw.split(/[?#]/)[0];
  try {
    path = decodeURI(path);
  } catch {
    // A malformed escape: keep the path as sent.
  }
  if (!/^\/(?![/\\])/.test(path) || /[\u0000-\u001f\u007f]/.test(path) || path.length > PAGE_PATH_MAX) return null;
  return path;
}
