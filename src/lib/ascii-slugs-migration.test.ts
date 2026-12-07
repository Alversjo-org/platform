import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { createDb, schema } from '@/db';

describe('0023_ascii_slugs migration', () => {
  it('rewrites non-ASCII slugs and de-duplicates collisions', async () => {
    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    await db.insert(schema.project).values([
      { id: 'p1', slug: 'alversjö-x', title: 'A', kind: 'event', ownerUserId: 'u1' },
      { id: 'p2', slug: 'alversjo-x', title: 'B', kind: 'event', ownerUserId: 'u1' },
    ]);
    const migration = readFileSync(join(process.cwd(), 'drizzle/0023_ascii_slugs.sql'), 'utf8');
    for (const stmt of migration.split('--> statement-breakpoint')) await db.execute(sql.raw(stmt));
    const rows = await db.select().from(schema.project);
    expect(rows.map((r) => r.slug).sort()).toEqual(['alversjo-x', 'alversjo-x-2']);
    expect(rows.find((r) => r.id === 'p2')!.slug).toBe('alversjo-x');
  });
});
