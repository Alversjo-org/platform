import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, schema, type Db } from '@/db';
import { InvalidTransitionError, ProjectNotFoundError, transitionStatus } from '@/lib/projects/service';
import {
  createPurchaseProject, fulfillPurchase, listFulfilledPurchaseProjects, listPurchaseProjects, undoFulfilledPurchase,
} from './purchase-service';

describe('createPurchaseProject', () => {
  it('creates a published purchase-kind project owned by the creator', async () => {
    const db: Db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    const p = await createPurchaseProject(db, { title: 'Woodchipper', summary: 'For clearing brush', ownerUserId: 'u1' });
    expect(p.kind).toBe('purchase');
    expect(p.status).toBe('published');
    expect(p.ownerUserId).toBe('u1');
  });

  it('gives colliding titles distinct slugs', async () => {
    const db: Db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    const a = await createPurchaseProject(db, { title: 'Ladder', summary: '', ownerUserId: 'u1' });
    const b = await createPurchaseProject(db, { title: 'Ladder', summary: '', ownerUserId: 'u1' });
    expect(a.slug).not.toBe(b.slug);
  });
});

describe('listPurchaseProjects', () => {
  it('lists only published purchase-kind projects', async () => {
    const db: Db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    const wanted = await createPurchaseProject(db, { title: 'Tractor', summary: '', ownerUserId: 'u1' });
    const fulfilled = await createPurchaseProject(db, { title: 'Digger', summary: '', ownerUserId: 'u1' });
    await transitionStatus(db, { projectId: fulfilled.id, to: 'closed', actorUserId: 'u1' });
    await db.insert(schema.project).values({ id: 'e1', slug: 'e1', title: 'An event', kind: 'event', status: 'published', ownerUserId: 'u1' });
    const list = await listPurchaseProjects(db);
    expect(list.map((p) => p.id)).toEqual([wanted.id]);
  });
});

describe('listFulfilledPurchaseProjects', () => {
  it('moves a got item to Fulfilled with a date, and undo brings it back with publishedAt unchanged', async () => {
    const db: Db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    const item = await createPurchaseProject(db, { title: 'Chainsaw', summary: '', ownerUserId: 'u1' });
    const other = await createPurchaseProject(db, { title: 'Rake', summary: '', ownerUserId: 'u1' });

    await transitionStatus(db, { projectId: item.id, to: 'closed', actorUserId: 'u1' });
    const fulfilled = await listFulfilledPurchaseProjects(db);
    expect(fulfilled.map((f) => f.project.id)).toEqual([item.id]);
    expect(fulfilled[0].fulfilledAt).toBeInstanceOf(Date);
    expect((await listPurchaseProjects(db)).map((p) => p.id)).toEqual([other.id]);

    const undone = await transitionStatus(db, { projectId: item.id, to: 'published', actorUserId: 'u1' });
    expect(undone.publishedAt?.getTime()).toBe(item.publishedAt?.getTime());
    expect(await listFulfilledPurchaseProjects(db)).toEqual([]);
    expect((await listPurchaseProjects(db)).map((p) => p.id).sort()).toEqual([item.id, other.id].sort());
  });
});

describe('fulfillPurchase and undoFulfilledPurchase', () => {
  it('fulfils a published purchase and undoes it', async () => {
    const db: Db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    const item = await createPurchaseProject(db, { title: 'Wheelbarrow', summary: '', ownerUserId: 'u1' });
    expect((await fulfillPurchase(db, { projectId: item.id, actorUserId: 'u1' })).status).toBe('closed');
    expect((await undoFulfilledPurchase(db, { projectId: item.id, actorUserId: 'u1' })).status).toBe('published');
  });

  it('refuses anything that is not a purchase in the right state, without changing it', async () => {
    const db: Db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    await db.insert(schema.project).values([
      { id: 'e-open', slug: 'e-open', title: 'Open event', kind: 'event', status: 'published', ownerUserId: 'u1' },
      { id: 'e-closed', slug: 'e-closed', title: 'Closed event', kind: 'event', status: 'closed', ownerUserId: 'u1' },
    ]);
    const item = await createPurchaseProject(db, { title: 'Saw', summary: '', ownerUserId: 'u1' });
    const status = async (id: string) => (await db.select().from(schema.project).where(eq(schema.project.id, id)))[0].status;

    await expect(undoFulfilledPurchase(db, { projectId: 'e-closed', actorUserId: 'u1' })).rejects.toBeInstanceOf(ProjectNotFoundError);
    expect(await status('e-closed')).toBe('closed');
    await expect(fulfillPurchase(db, { projectId: 'e-open', actorUserId: 'u1' })).rejects.toBeInstanceOf(ProjectNotFoundError);
    expect(await status('e-open')).toBe('published');
    await expect(undoFulfilledPurchase(db, { projectId: item.id, actorUserId: 'u1' })).rejects.toBeInstanceOf(InvalidTransitionError);
    expect(await status(item.id)).toBe('published');
  });
});
