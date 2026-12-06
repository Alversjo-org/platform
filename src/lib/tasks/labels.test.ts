import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, schema } from '@/db';
import { createTask, TaskNotFoundError } from './service';
import { listActivity } from './activity';
import {
  addLabelToTask, createLabel, deleteLabel, listLabels, removeLabelFromTask, updateLabel,
  InvalidLabelError, LabelForbiddenError, LabelNameTakenError, LabelNotFoundError,
} from './labels';

async function setup() {
  const db = await createDb('pglite://memory');
  await db.insert(schema.user).values([
    { id: 'u1', email: 'u1@example.org' },
    { id: 'u2', email: 'u2@example.org' },
    { id: 'u3', email: 'u3@example.org' },
  ]);
  const t1 = await createTask(db, { description: 'One', createdByUserId: 'u1' });
  const t2 = await createTask(db, { description: 'Two', createdByUserId: 'u1' });
  return { db, t1: t1.id, t2: t2.id };
}
const assignments = async (db: Awaited<ReturnType<typeof setup>>['db'], labelId: string) =>
  (await db.select().from(schema.taskLabelAssignment).where(eq(schema.taskLabelAssignment.labelId, labelId))).length;
const labelExists = async (db: Awaited<ReturnType<typeof setup>>['db'], id: string) =>
  (await db.select().from(schema.taskLabel).where(eq(schema.taskLabel.id, id))).length === 1;

describe('tasks/labels', () => {
  it('creates a label with a trimmed name', async () => {
    const { db } = await setup();
    const l = await createLabel(db, { name: '  Bug  ', color: '#ff0000', createdByUserId: 'u1' });
    expect(l.name).toBe('Bug');
    expect(l.color).toBe('#ff0000');
    expect(l.createdByUserId).toBe('u1');
  });

  it('rejects bad colours with InvalidLabelError', async () => {
    const { db } = await setup();
    for (const color of ['red', '#fff', '#gggggg', 'ff0000', '#ff00000']) {
      await expect(createLabel(db, { name: 'X', color, createdByUserId: 'u1' })).rejects.toBeInstanceOf(InvalidLabelError);
    }
    const l = await createLabel(db, { name: 'X', color: '#AbCdEf', createdByUserId: 'u1' });
    await expect(updateLabel(db, { labelId: l.id, color: 'blue' })).rejects.toBeInstanceOf(InvalidLabelError);
  });

  it('rejects empty and over-long names with InvalidLabelError', async () => {
    const { db } = await setup();
    await expect(createLabel(db, { name: '   ', color: '#000000', createdByUserId: 'u1' })).rejects.toBeInstanceOf(InvalidLabelError);
    await expect(createLabel(db, { name: 'x'.repeat(31), color: '#000000', createdByUserId: 'u1' })).rejects.toBeInstanceOf(InvalidLabelError);
    const ok = await createLabel(db, { name: 'x'.repeat(30), color: '#000000', createdByUserId: 'u1' });
    await expect(updateLabel(db, { labelId: ok.id, name: ' ' })).rejects.toBeInstanceOf(InvalidLabelError);
  });

  it('rejects a duplicate name case-insensitively', async () => {
    const { db } = await setup();
    await createLabel(db, { name: 'Bug', color: '#ff0000', createdByUserId: 'u1' });
    await expect(createLabel(db, { name: 'bUG', color: '#00ff00', createdByUserId: 'u2' })).rejects.toBeInstanceOf(LabelNameTakenError);
    await expect(createLabel(db, { name: ' BUG ', color: '#00ff00', createdByUserId: 'u2' })).rejects.toBeInstanceOf(LabelNameTakenError);
  });

  it('a differently-cased name that is not a duplicate can be created', async () => {
    const { db } = await setup();
    await createLabel(db, { name: 'Bug', color: '#ff0000', createdByUserId: 'u1' });
    const other = await createLabel(db, { name: 'BUGS', color: '#00ff00', createdByUserId: 'u1' });
    expect(other.name).toBe('BUGS');
    expect(await listLabels(db)).toHaveLength(2);
  });

  it('any member can rename or recolour; rename to a taken name fails', async () => {
    const { db } = await setup();
    const a = await createLabel(db, { name: 'Bug', color: '#ff0000', createdByUserId: 'u1' });
    const b = await createLabel(db, { name: 'Idea', color: '#00ff00', createdByUserId: 'u1' });
    const r = await updateLabel(db, { labelId: a.id, name: 'Defect', color: '#0000ff' });
    expect(r.name).toBe('Defect');
    expect(r.color).toBe('#0000ff');
    const c = await updateLabel(db, { labelId: a.id, color: '#123456' });
    expect(c.name).toBe('Defect');
    await expect(updateLabel(db, { labelId: b.id, name: 'defect' })).rejects.toBeInstanceOf(LabelNameTakenError);
  });

  it('renaming a label to its own name (different case) is allowed', async () => {
    const { db } = await setup();
    const a = await createLabel(db, { name: 'Bug', color: '#ff0000', createdByUserId: 'u1' });
    const r = await updateLabel(db, { labelId: a.id, name: 'BUG' });
    expect(r.name).toBe('BUG');
    const same = await updateLabel(db, { labelId: a.id, name: 'BUG' });
    expect(same.name).toBe('BUG');
  });

  it('update of an unknown label throws LabelNotFoundError', async () => {
    const { db } = await setup();
    await expect(updateLabel(db, { labelId: 'nope', color: '#000000' })).rejects.toBeInstanceOf(LabelNotFoundError);
  });

  it('adding a label twice leaves one assignment and one activity row', async () => {
    const { db, t1 } = await setup();
    const l = await createLabel(db, { name: 'Bug', color: '#ff0000', createdByUserId: 'u1' });
    await addLabelToTask(db, { taskId: t1, labelId: l.id, actorUserId: 'u2' });
    await addLabelToTask(db, { taskId: t1, labelId: l.id, actorUserId: 'u2' });
    expect(await assignments(db, l.id)).toBe(1);
    const acts = (await listActivity(db, t1)).filter((a) => a.kind === 'label_added');
    expect(acts).toHaveLength(1);
    expect(acts[0].actorUserId).toBe('u2');
    expect(acts[0].detail).toEqual({ labelId: l.id, name: 'Bug' });
  });

  it('removing records label_removed; removing an absent label is a no-op', async () => {
    const { db, t1 } = await setup();
    const l = await createLabel(db, { name: 'Bug', color: '#ff0000', createdByUserId: 'u1' });
    await removeLabelFromTask(db, { taskId: t1, labelId: l.id, actorUserId: 'u2' });
    expect((await listActivity(db, t1)).filter((a) => a.kind === 'label_removed')).toHaveLength(0);
    await addLabelToTask(db, { taskId: t1, labelId: l.id, actorUserId: 'u2' });
    await removeLabelFromTask(db, { taskId: t1, labelId: l.id, actorUserId: 'u2' });
    await removeLabelFromTask(db, { taskId: t1, labelId: l.id, actorUserId: 'u2' });
    expect(await assignments(db, l.id)).toBe(0);
    const acts = (await listActivity(db, t1)).filter((a) => a.kind === 'label_removed');
    expect(acts).toHaveLength(1);
    expect(acts[0].detail).toEqual({ labelId: l.id, name: 'Bug' });
  });

  it('add/remove with unknown task or label throws typed errors', async () => {
    const { db, t1 } = await setup();
    const l = await createLabel(db, { name: 'Bug', color: '#ff0000', createdByUserId: 'u1' });
    await expect(addLabelToTask(db, { taskId: 'nope', labelId: l.id, actorUserId: 'u1' })).rejects.toBeInstanceOf(TaskNotFoundError);
    await expect(addLabelToTask(db, { taskId: t1, labelId: 'nope', actorUserId: 'u1' })).rejects.toBeInstanceOf(LabelNotFoundError);
    await expect(removeLabelFromTask(db, { taskId: 'nope', labelId: l.id, actorUserId: 'u1' })).rejects.toBeInstanceOf(TaskNotFoundError);
  });

  it('deleting a label removes it from every task', async () => {
    const { db, t1, t2 } = await setup();
    const l = await createLabel(db, { name: 'Bug', color: '#ff0000', createdByUserId: 'u1' });
    const keep = await createLabel(db, { name: 'Keep', color: '#00ff00', createdByUserId: 'u1' });
    await addLabelToTask(db, { taskId: t1, labelId: l.id, actorUserId: 'u1' });
    await addLabelToTask(db, { taskId: t2, labelId: l.id, actorUserId: 'u1' });
    await addLabelToTask(db, { taskId: t1, labelId: keep.id, actorUserId: 'u1' });
    await deleteLabel(db, { labelId: l.id, actor: { id: 'u1', roles: [] } });
    expect(await labelExists(db, l.id)).toBe(false);
    expect(await assignments(db, l.id)).toBe(0);
    expect(await assignments(db, keep.id)).toBe(1);
    expect((await listLabels(db)).map((x) => x.id)).toEqual([keep.id]);
  });

  it('a non-creator non-admin gets LabelForbiddenError and nothing is removed', async () => {
    const { db, t1 } = await setup();
    const l = await createLabel(db, { name: 'Bug', color: '#ff0000', createdByUserId: 'u1' });
    await addLabelToTask(db, { taskId: t1, labelId: l.id, actorUserId: 'u1' });
    await expect(deleteLabel(db, { labelId: l.id, actor: { id: 'u2', roles: [] } })).rejects.toBeInstanceOf(LabelForbiddenError);
    expect(await labelExists(db, l.id)).toBe(true);
    expect(await assignments(db, l.id)).toBe(1);
  });

  it('an admin can delete anyone\'s label; unknown label throws LabelNotFoundError', async () => {
    const { db } = await setup();
    const l = await createLabel(db, { name: 'Bug', color: '#ff0000', createdByUserId: 'u1' });
    await deleteLabel(db, { labelId: l.id, actor: { id: 'u3', roles: ['admin'] } });
    expect(await labelExists(db, l.id)).toBe(false);
    await expect(deleteLabel(db, { labelId: l.id, actor: { id: 'u3', roles: ['admin'] } })).rejects.toBeInstanceOf(LabelNotFoundError);
  });

  it('listLabels is ordered by name case-insensitively', async () => {
    const { db } = await setup();
    await createLabel(db, { name: 'beta', color: '#000000', createdByUserId: 'u1' });
    await createLabel(db, { name: 'Alpha', color: '#000000', createdByUserId: 'u1' });
    await createLabel(db, { name: 'Gamma', color: '#000000', createdByUserId: 'u1' });
    expect((await listLabels(db)).map((l) => l.name)).toEqual(['Alpha', 'beta', 'Gamma']);
  });
});
