import path from 'node:path';
export class UnresolvedLinkError extends Error {
  constructor(public readonly file: string) {
    super(`Unresolved link to ${file}`);
    this.name = 'UnresolvedLinkError';
  }
}

/** An image the page points to by a relative path that has no uploaded URL. */
export class UnmappedImageError extends Error {
  constructor(public readonly url: string) {
    super(`No uploaded image for ${url}`);
    this.name = 'UnmappedImageError';
  }
}

/** Vault-relative image path in one spelling: percent-decoded, `./` and `a/../` folded. */
export function normaliseImagePath(target: string): string {
  return path.posix.normalize(decode(target));
}

const LINK_ITEM = /^\s*[-*+]\s+\[[^\]]*\]\(([^)\s]+)\)\s*$/;
const BULLET = /^\s*[-*+]\s/;

function decode(target: string): string {
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
}

/**
 * Removes a leading list made only of single links (tight or loose). Items that link to a page
 * the importer skips are kept, as a new list in the same place.
 */
export function dropLeadingLinkList(body: string, skippedRedirects: Record<string, string>): string {
  const lines = body.split('\n');
  let i = 0;
  while (i < lines.length && lines[i].trim() === '') i++;
  const items: string[] = [];
  let end = i;
  while (end < lines.length) {
    if (BULLET.test(lines[end])) {
      items.push(lines[end]);
      end++;
    } else if (lines[end].trim() === '') {
      let next = end;
      while (next < lines.length && lines[next].trim() === '') next++;
      if (next < lines.length && BULLET.test(lines[next])) end = next;
      else break;
    } else break;
  }
  if (items.length === 0) return body;
  const targets = items.map((l) => LINK_ITEM.exec(l)?.[1]);
  if (targets.some((t) => t === undefined)) return body;
  const kept = items.filter((_, n) => decode(targets[n]!) in skippedRedirects);
  const rest = lines.slice(end).join('\n').replace(/^\n+/, '');
  return kept.length ? `${kept.join('\n')}\n\n${rest}` : rest;
}

export function rewriteLinks(
  markdown: string,
  slugByFile: Map<string, string>,
  redirects: Record<string, string>,
): string {
  return markdown.replace(/\]\(([^)\s]+?\.md)(#[^)\s]*)?\)/g, (match, target: string, hash?: string) => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return match;
    const file = decode(target);
    const slug = slugByFile.get(file);
    if (slug !== undefined) return `](/wiki/${slug}${hash ?? ''})`;
    const redirect = redirects[file];
    if (redirect !== undefined) return `](${redirect})`;
    throw new UnresolvedLinkError(file);
  });
}

type Editor = {
  tryParseMarkdownToBlocks(md: string): Promise<Awaited<ReturnType<ParseFn>>>;
};
type ParseFn = (md: string) => Promise<AnyBlock[]>;

let editorPromise: Promise<Editor> | undefined;

// Dynamic imports so Node's ESM loader resolves these packages' `import` export condition even when
// this file is loaded as CommonJS (plain `tsx` runs). The /dom entry gives the editor a document
// without DOM globals.
function getEditor(): Promise<Editor> {
  editorPromise ??= (async () => {
    const { ServerBlockNoteEditor } = await import('@blocknote/server-util');
    const { getDocument } = await import('@blocknote/server-util/dom');
    return ServerBlockNoteEditor.create({}, getDocument()) as unknown as Editor;
  })();
  return editorPromise;
}

export async function markdownToBlocks(md: string): Promise<AnyBlock[]> {
  return (await getEditor()).tryParseMarkdownToBlocks(md);
}

type AnyBlock = {
  type: string;
  props: Record<string, unknown>;
  children?: AnyBlock[];
  [key: string]: unknown;
};

const FILENAME_LIKE = /\.(png|jpe?g|webp|avif|gif|heic)$/i;

export function placeImages<B extends AnyBlock>(
  blocks: B[],
  opts: { urlByFile: Map<string, string>; widths: number[] | null },
): { blocks: B[]; widthsApplied: boolean } {
  let count = 0;
  const countImages = (list: AnyBlock[]) => {
    for (const b of list) {
      if (b.type === 'image') count++;
      if (b.children) countImages(b.children);
    }
  };
  countImages(blocks);
  const widthsApplied = opts.widths !== null && opts.widths.length === count;

  let index = 0;
  const walk = (list: B[]): B[] =>
    list.map((b) => {
      const children = b.children ? (walk(b.children as B[]) as AnyBlock[]) : b.children;
      if (b.type !== 'image') return { ...b, children };
      const props = { ...b.props };
      const url = String(props.url ?? '');
      const absolute = /^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('/');
      const mapped = opts.urlByFile.get(url) ?? opts.urlByFile.get(normaliseImagePath(url));
      if (mapped === undefined && !absolute) throw new UnmappedImageError(url);
      props.url = mapped ?? url;
      for (const key of ['caption', 'name'] as const) {
        const v = props[key];
        if (typeof v === 'string' && FILENAME_LIKE.test(v)) props[key] = '';
      }
      const w = widthsApplied ? opts.widths![index] : undefined;
      if (w !== undefined && w < 0.95) props.previewWidth = Math.round(w * 730);
      index++;
      return { ...b, props, children };
    }) as B[];

  return { blocks: walk(blocks), widthsApplied };
}
