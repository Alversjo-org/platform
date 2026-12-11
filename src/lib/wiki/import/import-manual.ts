import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { eq } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { WikiPage } from '@/db/schema';
import { prepareImageUpload } from '@/lib/images/resize';
import type { ImageStorage } from '@/lib/images/storage';
import { slugify } from '@/lib/slug';
import { normalizeIcon } from '../icon';
import { createPage, getPageByImportSource, movePage, restorePage, updatePage } from '../page-service';
import { RESERVED_WIKI_SLUGS } from '../slug';
import { dropLeadingLinkList, markdownToBlocks, placeImages, rewriteLinks } from './transform';
import { readVault, SKIP_REDIRECTS, type VaultPage } from './vault';

export { UnresolvedLinkError } from './transform';
export { MissingImageError } from './vault';

/** The captured Coda layout (`coda-layout.json`): sidebar tree, icons and image widths per page. */
export type CodaLayout = {
  capturedAt: string;
  columnPx?: number;
  pages: {
    url: string;
    title: string;
    codaIcon: string | null;
    parentUrl: string | null;
    position: number;
    /** Displayed width of each image, in document order, as a fraction of the page's text column. */
    imageWidths: number[];
    columnPx?: number;
    /** Set when capturing this page failed: its widths are then unknown. */
    error?: string;
  }[];
  /** Emoji chosen for each Coda icon name. */
  emoji: Record<string, string>;
};

/** `move`: content unchanged, only the parent or position differs. */
export type ImportAction = 'create' | 'update' | 'move' | 'unchanged';

export type ImportReport = {
  /** Parent-first, siblings in layout order. */
  pages: {
    file: string;
    title: string;
    slug: string;
    parentFile: string | null;
    position: number;
    icon: string | null;
    action: ImportAction;
    /** Links to other imported pages, rewritten to /wiki/<slug>. */
    internalLinks: number;
    /** Links to skipped vault pages, sent to platform pages instead. */
    redirectedLinks: { target: string; to: string }[];
  }[];
  images: {
    /** Distinct image files the imported pages reference. */
    referenced: number;
    /** Of those, how many aren't in storage yet (a dry run would upload these). */
    notInStorage: number;
    /** Uploaded by this run (always 0 in a dry run). */
    uploaded: number;
  };
  /** Pages whose image widths weren't applied: image count differs from the layout (either way), or the capture failed on a page with images. */
  widthFallbacks: string[];
  treeWarnings: string[];
};

export class SlugClashError extends Error {
  constructor(public readonly slugs: string[]) {
    super(`Slug already taken or planned twice: ${slugs.join(', ')}`);
    this.name = 'SlugClashError';
  }
}

export class LayoutMismatchError extends Error {
  constructor(public readonly files: string[], message = `Not in the Coda layout: ${files.join(', ')}`) {
    super(message);
    this.name = 'LayoutMismatchError';
  }
}

/** Drops the hash, the query and trailing slashes; otherwise compared as-is. */
export function normaliseUrl(url: string): string {
  return url.replace(/#.*$/, '').replace(/\?.*$/, '').replace(/\/+$/, '');
}

type LayoutPage = CodaLayout['pages'][number];
type PlannedPage = {
  vault: VaultPage;
  /** The vault title, minus a leading emoji that became the icon. */
  title: string;
  layout: LayoutPage;
  parentFile: string | null;
  position: number;
  icon: string | null;
  slug: string;
  existing: WikiPage | null;
  content?: unknown;
  action?: ImportAction;
  internalLinks: number;
  redirectedLinks: { target: string; to: string }[];
};

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Splits "🔨 Tools" into the emoji and the rest; null when the title doesn't start with one emoji grapheme. */
export function splitLeadingEmoji(title: string): { icon: string; title: string } | null {
  const first = graphemes.segment(title)[Symbol.iterator]().next().value?.segment;
  const icon = first ? normalizeIcon(first) : null;
  if (!icon) return null;
  const rest = title.slice(first!.length).replace(/^\s+/, '');
  return rest ? { icon, title: rest } : null;
}

function decode(target: string): string {
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
}

/** Content compared without BlockNote's random block ids, and as stored (JSON, key order ignored). */
function sameContent(a: unknown, b: unknown): boolean {
  const strip = (v: unknown): unknown => JSON.parse(JSON.stringify(v), (key, value) => (key === 'id' ? undefined : value));
  return isDeepStrictEqual(strip(a), strip(b));
}

/**
 * Imports the Obsidian vault into the wiki, shaped by the captured Coda layout. With `apply: false`
 * it only plans: no rows are written and no images uploaded. Re-runs upsert by vault file name.
 */
export async function importManual(
  db: Db,
  opts: { vaultDir: string; layout: CodaLayout; storage: ImageStorage; actorUserId: string; apply: boolean },
): Promise<ImportReport> {
  const { layout, storage, apply } = opts;
  const vault = await readVault(opts.vaultDir);

  // 1. Tree: match every vault page to the layout by URL.
  const layoutByUrl = new Map(layout.pages.map((p) => [normaliseUrl(p.url), p]));
  const missing = vault.filter((p) => !layoutByUrl.has(normaliseUrl(p.sourceUrl))).map((p) => p.file);
  if (missing.length) throw new LayoutMismatchError(missing);
  const fileByUrl = new Map(vault.map((p) => [normaliseUrl(p.sourceUrl), p.file]));

  const tops = layout.pages.filter((p) => p.parentUrl === null);
  if (tops.length !== 1) throw new LayoutMismatchError([], `The layout must have exactly one top-level page, found ${tops.length}`);
  const rootFile = fileByUrl.get(normaliseUrl(tops[0].url));
  if (!rootFile) throw new LayoutMismatchError([], `The layout's top-level page (${tops[0].url}) is not an imported vault page`);

  const treeWarnings: string[] = [];
  const plan = new Map<string, PlannedPage>();
  for (const page of vault) {
    const lp = layoutByUrl.get(normaliseUrl(page.sourceUrl))!;
    let parentFile: string | null = null;
    if (page.file !== rootFile) {
      const mapped = lp.parentUrl ? fileByUrl.get(normaliseUrl(lp.parentUrl)) : undefined;
      if (mapped && mapped !== page.file) parentFile = mapped;
      else {
        parentFile = rootFile;
        treeWarnings.push(`${page.file}: layout parent ${lp.parentUrl ?? '(none)'} is not an imported page; placed under ${rootFile}`);
      }
    }
    const layoutIcon = lp.codaIcon ? (layout.emoji[lp.codaIcon] ?? null) : null;
    const fromTitle = layoutIcon ? null : splitLeadingEmoji(page.title);
    plan.set(page.file, {
      vault: page,
      title: fromTitle?.title ?? page.title,
      layout: lp,
      parentFile,
      position: lp.position,
      icon: layoutIcon ?? fromTitle?.icon ?? null,
      slug: '',
      existing: await getPageByImportSource(db, page.file),
      internalLinks: 0,
      redirectedLinks: [],
    });
  }

  // Parent-first order (depth-first from the root, siblings by position); a page not reached sits in a cycle.
  const childrenOf = new Map<string, PlannedPage[]>();
  for (const p of plan.values()) {
    if (p.parentFile === null) continue;
    childrenOf.set(p.parentFile, [...(childrenOf.get(p.parentFile) ?? []), p]);
  }
  const ordered: PlannedPage[] = [];
  const visit = (p: PlannedPage) => {
    ordered.push(p);
    const kids = (childrenOf.get(p.vault.file) ?? []).sort((a, b) => a.position - b.position || a.vault.file.localeCompare(b.vault.file));
    kids.forEach(visit);
  };
  visit(plan.get(rootFile)!);
  if (ordered.length !== plan.size) {
    const cut = [...plan.keys()].filter((f) => !ordered.some((p) => p.vault.file === f));
    throw new LayoutMismatchError(cut, `The layout's parents form a loop: ${cut.join(', ')}`);
  }

  // Cross-check: a page's leading link list should list its own children.
  for (const p of ordered) {
    const body = p.vault.body;
    const list = body.slice(0, body.length - dropLeadingLinkList(body, {}).length);
    for (const m of list.matchAll(/\]\(([^)\s]+?\.md)\)/g)) {
      const listed = plan.get(decode(m[1]));
      if (listed && listed.parentFile !== p.vault.file) {
        treeWarnings.push(`${p.vault.file} lists ${listed.vault.file}, but the layout places it under ${listed.parentFile ?? '(top level)'}`);
      }
    }
  }

  // 2. Slugs: an already-imported page keeps its slug; a new one must find its slug free.
  const clashes = new Set<string>();
  const planned = new Set<string>();
  for (const p of ordered) {
    p.slug = p.existing?.slug ?? slugify(p.title);
    if (planned.has(p.slug)) clashes.add(p.slug);
    planned.add(p.slug);
    if (p.existing) continue;
    if (RESERVED_WIKI_SLUGS.has(p.slug)) clashes.add(p.slug);
    const [holder] = await db.select({ importSourceFile: schema.wikiPage.importSourceFile }).from(schema.wikiPage).where(eq(schema.wikiPage.slug, p.slug));
    if (holder && holder.importSourceFile !== p.vault.file) clashes.add(p.slug);
  }
  if (clashes.size) throw new SlugClashError([...clashes]);
  const slugByFile = new Map(ordered.map((p) => [p.vault.file, p.slug]));

  // 3. Content. Links first, so an unresolved link fails the run before any upload.
  const markdown = new Map<string, string>();
  for (const p of ordered) {
    const body = dropLeadingLinkList(p.vault.body, SKIP_REDIRECTS);
    markdown.set(p.vault.file, rewriteLinks(body, slugByFile, SKIP_REDIRECTS));
    // Same targets rewriteLinks matches; it has already thrown on any it can't resolve.
    for (const m of body.matchAll(/\]\(([^)\s]+?\.md)(?:#[^)\s]*)?\)/g)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(m[1])) continue;
      const target = decode(m[1]);
      if (slugByFile.has(target)) p.internalLinks++;
      else p.redirectedLinks.push({ target, to: SKIP_REDIRECTS[target] });
    }
  }

  // Keyed by the source bytes, so re-runs give the same URL and find the image already stored.
  const images = { referenced: 0, notInStorage: 0, uploaded: 0 };
  const urlByImage = new Map<string, string>();
  const imageUrl = async (file: string): Promise<string> => {
    const known = urlByImage.get(file);
    if (known) return known;
    const bytes = await readFile(path.join(opts.vaultDir, file));
    const key = `wiki/import/${createHash('sha256').update(bytes).digest('hex')}.webp`;
    let url = `/images/${key}`;
    images.referenced++;
    if (!(await storage.get(key))) {
      images.notInStorage++;
      if (apply) {
        const { buffer, contentType } = await prepareImageUpload(bytes);
        url = await storage.put(key, buffer, contentType);
        images.uploaded++;
      }
    }
    urlByImage.set(file, url);
    return url;
  };

  const widthFallbacks: string[] = [];
  for (const p of ordered) {
    const urls = new Map<string, string>();
    for (const image of p.vault.images) urls.set(image, await imageUrl(image));
    const blocks = await markdownToBlocks(markdown.get(p.vault.file)!);
    const placed = placeImages(blocks, { urlByFile: urls, widths: p.layout.error ? null : p.layout.imageWidths });
    // Listed when images lose their widths, or Coda showed images the vault page doesn't have.
    const codaHadImages = !p.layout.error && p.layout.imageWidths.length > 0;
    if (!placed.widthsApplied && (p.vault.images.length > 0 || codaHadImages)) widthFallbacks.push(p.vault.file);
    p.content = placed.blocks;
    const e = p.existing;
    if (!e) p.action = 'create';
    else if (e.status !== 'published' || e.title !== p.title || e.icon !== p.icon || !sameContent(e.content, p.content)) p.action = 'update';
    else {
      // A parent that is about to be created has no id yet, so the page certainly moves.
      const parent = p.parentFile ? plan.get(p.parentFile)!.existing : null;
      const sameParent = p.parentFile ? parent !== null && e.parentId === parent.id : e.parentId === null;
      p.action = sameParent && e.position === p.position ? 'unchanged' : 'move';
    }
  }

  // 4. Write, parents first.
  if (apply) {
    const idByFile = new Map<string, string>();
    for (const p of ordered) {
      const parentId = p.parentFile ? idByFile.get(p.parentFile)! : null;
      let id: string;
      if (!p.existing) {
        const page = await createPage(db, {
          title: p.title,
          icon: p.icon,
          content: p.content,
          parentId,
          createdByUserId: opts.actorUserId,
          importSourceFile: p.vault.file,
          importSourceUrl: p.vault.sourceUrl,
        });
        if (page.slug !== p.slug) throw new Error(`${p.vault.file} was created as ${page.slug}, not the planned ${p.slug}`);
        id = page.id;
      } else {
        id = p.existing.id;
        if (p.action === 'update') {
          if (p.existing.status !== 'published') await restorePage(db, id);
          await updatePage(db, {
            pageId: id,
            title: p.title,
            icon: p.icon,
            content: p.content,
            expectedVersion: p.existing.version,
            editedByUserId: opts.actorUserId,
          });
        }
      }
      await movePage(db, { pageId: id, parentId, position: p.position });
      idByFile.set(p.vault.file, id);
    }
  }

  return {
    pages: ordered.map((p) => ({
      file: p.vault.file,
      title: p.title,
      slug: p.slug,
      parentFile: p.parentFile,
      position: p.position,
      icon: p.icon,
      action: p.action!,
      internalLinks: p.internalLinks,
      redirectedLinks: p.redirectedLinks,
    })),
    images,
    widthFallbacks,
    treeWarnings,
  };
}
