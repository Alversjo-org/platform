import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, schema, type Db } from '@/db';
import { LocalImageStorage } from '@/lib/images/storage';
import { createPage } from '../page-service';
import { importManual, LayoutMismatchError, SlugClashError, type CodaLayout } from './import-manual';

const fixture = path.join(__dirname, '__fixtures__', 'vault');

const layout = (): CodaLayout => ({
  capturedAt: '2026-01-01T00:00:00Z',
  pages: [
    { url: 'https://example.org/docs/Root/', title: 'Root page', codaIcon: null, parentUrl: null, position: 0, imageWidths: [] },
    { url: 'https://example.org/docs/Child?x=1#top', title: 'Child page', codaIcon: 'toilet-paper', parentUrl: 'https://example.org/docs/Root', position: 0, imageWidths: [0.5] },
    { url: 'https://example.org/docs/Events', title: 'Events', codaIcon: null, parentUrl: 'https://example.org/docs/Root', position: 1, imageWidths: [] },
  ],
  emoji: { 'toilet-paper': '🧻' },
});

type Block = { type: string; props: Record<string, unknown>; content?: unknown; children?: Block[] };

async function countFiles(dir: string): Promise<number> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries.filter((e) => e.isFile()).length;
}

describe('importManual', () => {
  let db: Db;
  let tmp: string;
  let vaultDir: string;
  let imageDir: string;
  let storage: LocalImageStorage;

  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'admin', email: 'admin@example.org' });
    tmp = await mkdtemp(path.join(os.tmpdir(), 'wiki-import-'));
    vaultDir = path.join(tmp, 'vault');
    imageDir = path.join(tmp, 'images');
    await cp(fixture, vaultDir, { recursive: true });
    storage = new LocalImageStorage(imageDir);
  });
  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  const run = (apply: boolean, l: CodaLayout = layout()) =>
    importManual(db, { vaultDir, layout: l, storage, actorUserId: 'admin', apply });

  it('dry run plans two pages and writes and uploads nothing', async () => {
    const report = await run(false);
    expect(report.pages.map((p) => [p.file, p.slug, p.parentFile, p.icon, p.action])).toEqual([
      ['Root.md', 'root-page', null, null, 'create'],
      ['Child.md', 'child-page', 'Root.md', '🧻', 'create'],
    ]);
    expect(report.images).toEqual({ referenced: 1, notInStorage: 1, uploaded: 0 });
    expect(report.widthFallbacks).toEqual([]);
    const [root, child] = report.pages;
    expect(root.internalLinks).toBe(0);
    expect(root.redirectedLinks).toEqual([{ target: 'Events.md', to: '/events' }, { target: 'Stuff-Wish-List.md', to: '/wishlist' }]);
    expect(child.internalLinks).toBe(1);
    expect(child.redirectedLinks).toEqual([]);
    expect(await db.select().from(schema.wikiPage)).toHaveLength(0);
    expect(await countFiles(imageDir)).toBe(0);
  });

  it('apply creates the root at top level and the child under it', async () => {
    const report = await run(true);
    expect(report.pages.map((p) => p.action)).toEqual(['create', 'create']);
    expect(report.images).toEqual({ referenced: 1, notInStorage: 1, uploaded: 1 });
    expect(await countFiles(imageDir)).toBe(1);

    const pages = await db.select().from(schema.wikiPage);
    const root = pages.find((p) => p.importSourceFile === 'Root.md')!;
    const child = pages.find((p) => p.importSourceFile === 'Child.md')!;
    expect(root).toMatchObject({ slug: 'root-page', title: 'Root page', parentId: null, icon: null, importSourceUrl: 'https://example.org/docs/Root' });
    expect(child).toMatchObject({ slug: 'child-page', parentId: root.id, icon: '🧻', position: 0 });

    const childJson = JSON.stringify(child.content);
    expect(childJson).toContain('"href":"/wiki/root-page"');
    const image = (child.content as Block[]).find((b) => b.type === 'image')!;
    expect(image.props.url).toMatch(/^\/images\/wiki\/import\/[0-9a-f]{64}\.webp$/);
    expect(image.props.previewWidth).toBe(365);
    expect(image.props.name).toBe('');

    // The root's leading list keeps only the links to skipped pages, redirected.
    const rootJson = JSON.stringify(root.content);
    expect(rootJson).not.toContain('Child page');
    expect(rootJson).toContain('"href":"/events"');
    expect(rootJson).toContain('"href":"/wishlist"');
    expect(rootJson).toContain('Permits');
  });

  it('a second apply changes nothing and uploads nothing', async () => {
    await run(true);
    const before = await db.select().from(schema.wikiPageRevision);
    const report = await run(true);
    expect(report.pages.map((p) => p.action)).toEqual(['unchanged', 'unchanged']);
    expect(report.images).toEqual({ referenced: 1, notInStorage: 0, uploaded: 0 });
    expect(await db.select().from(schema.wikiPage)).toHaveLength(2);
    expect(await db.select().from(schema.wikiPageRevision)).toHaveLength(before.length);
    // A dry run after an apply also sees nothing to do.
    expect((await run(false)).pages.map((p) => p.action)).toEqual(['unchanged', 'unchanged']);
  });

  it('an edited vault page is updated with one new revision', async () => {
    await run(true);
    const childFile = path.join(vaultDir, 'Child.md');
    await writeFile(childFile, (await readFile(childFile, 'utf8')).replace('Back to the', 'Return to the'));
    const report = await run(true);
    expect(report.pages.map((p) => [p.file, p.action])).toEqual([['Root.md', 'unchanged'], ['Child.md', 'update']]);
    const [child] = await db.select().from(schema.wikiPage).where(eq(schema.wikiPage.importSourceFile, 'Child.md'));
    expect(child.version).toBe(2);
    expect(JSON.stringify(child.content)).toContain('Return to the');
    expect(await db.select().from(schema.wikiPageRevision).where(eq(schema.wikiPageRevision.pageId, child.id))).toHaveLength(2);
  });

  it('refuses when an unrelated page already holds a planned slug', async () => {
    await createPage(db, { title: 'Child page', content: [], createdByUserId: 'admin' });
    await expect(run(true)).rejects.toThrow(SlugClashError);
    await expect(run(true)).rejects.toMatchObject({ slugs: ['child-page'] });
    expect(await db.select().from(schema.wikiPage)).toHaveLength(1);
  });

  it('refuses a planned slug that is a reserved wiki route', async () => {
    const childFile = path.join(vaultDir, 'Child.md');
    await writeFile(childFile, (await readFile(childFile, 'utf8')).replace('title: "Child page"', 'title: "Search"'));
    await expect(run(false)).rejects.toMatchObject({ name: 'SlugClashError', slugs: ['search'] });
  });

  it('restores a soft-deleted imported page on the next apply', async () => {
    await run(true);
    const [child] = await db.select().from(schema.wikiPage).where(eq(schema.wikiPage.importSourceFile, 'Child.md'));
    await db.update(schema.wikiPage).set({ status: 'deleted' }).where(eq(schema.wikiPage.id, child.id));
    const report = await run(true);
    expect(report.pages.map((p) => p.action)).toEqual(['unchanged', 'update']);
    const [after] = await db.select().from(schema.wikiPage).where(eq(schema.wikiPage.id, child.id));
    expect(after).toMatchObject({ status: 'published', version: 2 });
  });

  it('reports a page whose only change is its place in the tree as a move, without a revision', async () => {
    await run(true);
    const revisions = (await db.select().from(schema.wikiPageRevision)).length;
    const l = layout();
    l.pages[1].position = 3;
    const report = await run(true, l);
    expect(report.pages.map((p) => [p.file, p.action])).toEqual([['Root.md', 'unchanged'], ['Child.md', 'move']]);
    const [child] = await db.select().from(schema.wikiPage).where(eq(schema.wikiPage.importSourceFile, 'Child.md'));
    expect(child).toMatchObject({ position: 3, version: 1 });
    expect(await db.select().from(schema.wikiPageRevision)).toHaveLength(revisions);
    expect((await run(false, l)).pages.map((p) => p.action)).toEqual(['unchanged', 'unchanged']);
  });

  it('refuses when a vault page is missing from the layout', async () => {
    const l = layout();
    l.pages = l.pages.filter((p) => !p.url.includes('Child'));
    await expect(run(false, l)).rejects.toThrow(LayoutMismatchError);
    await expect(run(false, l)).rejects.toMatchObject({ files: ['Child.md'] });
  });

  it('attaches a page whose layout parent is not imported to the root, with a warning', async () => {
    const l = layout();
    l.pages[1].parentUrl = 'https://example.org/docs/Events';
    const report = await run(false, l);
    expect(report.pages.find((p) => p.file === 'Child.md')!.parentFile).toBe('Root.md');
    expect(report.treeWarnings).toEqual([expect.stringContaining('Child.md')]);
  });

  it('turns a leading title emoji into the icon when the layout gives none', async () => {
    const rootFile = path.join(vaultDir, 'Root.md');
    await writeFile(rootFile, (await readFile(rootFile, 'utf8')).replace(/title: "Root page"/, 'title: "🔨 Root page"'));
    const report = await run(true);
    expect(report.pages[0]).toMatchObject({ title: 'Root page', icon: '🔨', slug: 'root-page' });
    const [root] = await db.select().from(schema.wikiPage).where(eq(schema.wikiPage.importSourceFile, 'Root.md'));
    expect(root).toMatchObject({ title: 'Root page', icon: '🔨' });
    expect((await run(false)).pages.map((p) => p.action)).toEqual(['unchanged', 'unchanged']);
  });

  it('keeps a leading title emoji when the layout already gives an icon', async () => {
    const childFile = path.join(vaultDir, 'Child.md');
    await writeFile(childFile, (await readFile(childFile, 'utf8')).replace('title: "Child page"', 'title: "🔨 Child page"'));
    const report = await run(false);
    expect(report.pages[1]).toMatchObject({ title: '🔨 Child page', icon: '🧻' });
  });

  it('falls back to full-width images when the layout image count differs or the capture failed', async () => {
    const l = layout();
    l.pages[1].imageWidths = [0.5, 0.4];
    expect((await run(false, l)).widthFallbacks).toEqual(['Child.md']);
    const failed = layout();
    failed.pages[1].error = 'timeout';
    const report = await run(false, failed);
    expect(report.widthFallbacks).toEqual(['Child.md']);
    // Root has no images, so a failed capture there falls back to nothing.
    const rootFailed = layout();
    rootFailed.pages[0].error = 'timeout';
    expect((await run(false, rootFailed)).widthFallbacks).toEqual([]);
    // Coda showed an image the vault's Root doesn't have.
    const rootHadImage = layout();
    rootHadImage.pages[0].imageWidths = [0.5];
    expect((await run(false, rootHadImage)).widthFallbacks).toEqual(['Root.md']);
  });
});
