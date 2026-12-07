import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { createDb, schema } from '@/db';
import { slugify } from '@/lib/slug';

async function runMigration(db: Awaited<ReturnType<typeof createDb>>) {
  const migration = readFileSync(join(process.cwd(), 'drizzle/0023_ascii_slugs.sql'), 'utf8');
  for (const stmt of migration.split('--> statement-breakpoint')) await db.execute(sql.raw(stmt));
}

describe('0023_ascii_slugs migration', () => {
  it('rewrites non-ASCII slugs and de-duplicates collisions', async () => {
    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    await db.insert(schema.project).values([
      { id: 'p1', slug: 'alversjö-x', title: 'A', kind: 'event', ownerUserId: 'u1' },
      { id: 'p2', slug: 'alversjo-x', title: 'B', kind: 'event', ownerUserId: 'u1' },
    ]);
    await runMigration(db);
    const rows = await db.select().from(schema.project);
    expect(rows.map((r) => r.slug).sort()).toEqual(['alversjo-x', 'alversjo-x-2']);
    expect(rows.find((r) => r.id === 'p2')!.slug).toBe('alversjo-x');
  });

  it('produces exactly slugify() for accented letters, in projects and wiki pages, and numbers three-way collisions', async () => {
    const samples = [
      'café-niño', 'škola-žlutý', 'čaj-řeka', 'őrült', 'łódź', 'đakovo', 'œuvre', 'straße', 'æble', 'øl',
      'å-ä-ö-é-ü', 'ÅÄÖ-ÉÜ', 'ğüneş', 'ąęć', 'ÿ', 'ĳsselmeer', 'ſun', 'ħ-ŧ',
    ];
    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    await db.insert(schema.project).values(
      samples.map((s, i) => ({ id: `p${i}`, slug: `x-${s}`, title: 'T', kind: 'event' as const, ownerUserId: 'u1' })),
    );
    await db.insert(schema.project).values([
      { id: 'c1', slug: 'zoë-y', title: 'T', kind: 'event', ownerUserId: 'u1' },
      { id: 'c2', slug: 'zoé-y', title: 'T', kind: 'event', ownerUserId: 'u1' },
      { id: 'c3', slug: 'zoè-y', title: 'T', kind: 'event', ownerUserId: 'u1' },
    ]);
    await db.insert(schema.wikiPage).values(
      samples.slice(0, 5).map((s, i) => ({ id: `w${i}`, slug: `x-${s}`, title: 'T', content: {}, createdByUserId: 'u1' })),
    );
    await runMigration(db);
    const projects = await db.select().from(schema.project);
    samples.forEach((s, i) => expect(projects.find((r) => r.id === `p${i}`)!.slug, s).toBe(slugify(`x-${s}`)));
    expect(['c1', 'c2', 'c3'].map((id) => projects.find((r) => r.id === id)!.slug).sort()).toEqual(['zoe-y', 'zoe-y-2', 'zoe-y-3']);
    const pages = await db.select().from(schema.wikiPage);
    samples.slice(0, 5).forEach((s, i) => expect(pages.find((r) => r.id === `w${i}`)!.slug, s).toBe(slugify(`x-${s}`)));
  });
});
