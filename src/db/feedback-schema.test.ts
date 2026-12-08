import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, schema } from '@/db';

describe('feedback schema', () => {
  it('applies defaults and cascades on user delete', async () => {
    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    await db.insert(schema.feedback).values({
      id: 'f1', reporterUserId: 'u1', kind: 'bug', body: 'Broken',
      pagePath: '/events', pageTitle: 'Events', viewportW: 390, viewportH: 844,
      dpr: 2, userAgent: 'test', appVersion: 'abc',
    });
    const [row] = await db.select().from(schema.feedback).where(eq(schema.feedback.id, 'f1'));
    expect(row.status).toBe('new');
    expect(row.needsReply).toBe(false);
    expect(row.anchor).toBeNull();

    await db.insert(schema.feedbackComment).values({ id: 'c1', feedbackId: 'f1', authorUserId: 'u1', body: 'hi' });
    await db.insert(schema.feedbackFollower).values({ feedbackId: 'f1', userId: 'u1' });
    await db.insert(schema.feedbackActivity).values({ id: 'a1', feedbackId: 'f1', kind: 'created' });

    await db.delete(schema.user).where(eq(schema.user.id, 'u1'));
    expect(await db.select().from(schema.feedback)).toHaveLength(0);
    expect(await db.select().from(schema.feedbackComment)).toHaveLength(0);
    expect(await db.select().from(schema.feedbackFollower)).toHaveLength(0);
    expect(await db.select().from(schema.feedbackActivity)).toHaveLength(0);
  });
});
