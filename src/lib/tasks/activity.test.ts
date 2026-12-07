import { describe, expect, it } from 'vitest';
import { createDb, schema } from '@/db';
import { createTask } from './service';
import { listActivity, recordActivity } from './activity';

const tick = () => new Promise((r) => setTimeout(r, 8));

describe('tasks/activity', () => {
  it('records activity and lists it newest first with a limit', async () => {
    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    const t = await createTask(db, { description: 'x', createdByUserId: 'u1' });
    await tick();
    await recordActivity(db, { taskId: t.id, actorUserId: 'u1', kind: 'comment_added', detail: { n: 1 } });
    await tick();
    await recordActivity(db, { taskId: t.id, actorUserId: 'u1', kind: 'due_set' });
    const all = await listActivity(db, t.id);
    expect(all.map((a) => a.kind)).toEqual(['due_set', 'comment_added', 'created']);
    expect(all[1].detail).toEqual({ n: 1 });
    expect(await listActivity(db, t.id, 2)).toHaveLength(2);
  });
});
