import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { Project } from '@/db/schema';
import { slugify } from '@/lib/slug';
import { uniqueSlug } from './service';

export async function createPurchaseProject(
  db: Db,
  input: { title: string; summary: string; body?: string; ownerUserId: string },
): Promise<Project> {
  const slug = await uniqueSlug(db, slugify(input.title));
  const [row] = await db.insert(schema.project).values({
    id: randomUUID(), slug, title: input.title, summary: input.summary, body: input.body ?? '',
    kind: 'purchase', status: 'published', visibility: 'members', ownerUserId: input.ownerUserId,
    publishedAt: new Date(),
  }).returning();
  return row;
}

export function listPurchaseProjects(db: Db): Promise<Project[]> {
  return db.select().from(schema.project)
    .where(and(eq(schema.project.kind, 'purchase'), eq(schema.project.status, 'published')))
    .orderBy(desc(schema.project.createdAt));
}

/**
 * Purchase items members have marked as got (`closed`), most recently fulfilled first. `fulfilledAt` is
 * when the latest `status_change` to `closed` was logged, falling back to the project's `updatedAt`.
 */
export async function listFulfilledPurchaseProjects(db: Db): Promise<{ project: Project; fulfilledAt: Date }[]> {
  const projects = await db.select().from(schema.project)
    .where(and(eq(schema.project.kind, 'purchase'), eq(schema.project.status, 'closed')));
  if (projects.length === 0) return [];
  const logs = await db.select().from(schema.decisionLog)
    .where(and(
      eq(schema.decisionLog.entity, 'project'),
      eq(schema.decisionLog.action, 'status_change'),
      inArray(schema.decisionLog.entityId, projects.map((p) => p.id)),
    ))
    .orderBy(desc(schema.decisionLog.createdAt));
  const closedAt = new Map<string, Date>();
  for (const log of logs) {
    if (closedAt.has(log.entityId)) continue;
    let to: unknown;
    try { to = (JSON.parse(log.diff) as { to?: unknown }).to; } catch { continue; }
    if (to === 'closed') closedAt.set(log.entityId, log.createdAt);
  }
  return projects
    .map((project) => ({ project, fulfilledAt: closedAt.get(project.id) ?? project.updatedAt }))
    .sort((a, b) => b.fulfilledAt.getTime() - a.fulfilledAt.getTime());
}
