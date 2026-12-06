import { describe, expect, it } from 'vitest';
import { createDb, schema } from '@/db';
import { createTask, TaskNotFoundError } from './service';
import { listActivity } from './activity';
import { dueState, InvalidDueDateError, setDueDate } from './due';

describe('dueState', () => {
  const now = new Date('2026-06-10T10:00:00Z'); // 12:00 in Stockholm
  it('classifies dates', () => {
    expect(dueState(null, now)).toBe('none');
    expect(dueState('2026-06-09', now)).toBe('overdue');
    expect(dueState('2026-06-10', now)).toBe('soon');
    expect(dueState('2026-06-11', now)).toBe('soon');
    expect(dueState('2026-06-17', now)).toBe('soon');
    expect(dueState('2026-06-18', now)).toBe('plain');
  });
  it('uses the Stockholm day, not UTC', () => {
    // 23:30 UTC on the 9th is already the 10th in Stockholm (CEST).
    const late = new Date('2026-06-09T23:30:00Z');
    expect(dueState('2026-06-09', late)).toBe('overdue');
    expect(dueState('2026-06-10', late)).toBe('soon');
  });
  it('counts calendar days across the spring DST change (2026-03-29)', () => {
    const now = new Date('2026-03-26T12:00:00Z');
    expect(dueState('2026-04-02', now)).toBe('soon');
    expect(dueState('2026-04-03', now)).toBe('plain');
  });
  it('counts calendar days across the autumn DST change (2026-10-25)', () => {
    const now = new Date('2026-10-22T12:00:00Z');
    expect(dueState('2026-10-29', now)).toBe('soon');
    expect(dueState('2026-10-30', now)).toBe('plain');
    expect(dueState('2026-10-21', now)).toBe('overdue');
  });
});

async function setup() {
  const db = await createDb('pglite://memory');
  await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
  const t = await createTask(db, { description: 'Task', createdByUserId: 'u1' });
  return { db, taskId: t.id };
}

describe('setDueDate', () => {
  it('sets and clears, recording activity', async () => {
    const { db, taskId } = await setup();
    const t = await setDueDate(db, { taskId, date: '2026-07-01', actorUserId: 'u1' });
    expect(t.dueDate).toBe('2026-07-01');
    const c = await setDueDate(db, { taskId, date: null, actorUserId: 'u1' });
    expect(c.dueDate).toBeNull();
    const kinds = (await listActivity(db, taskId)).map((a) => a.kind);
    expect(kinds).toContain('due_set');
    expect(kinds).toContain('due_cleared');
  });
  it('records nothing when unchanged', async () => {
    const { db, taskId } = await setup();
    await setDueDate(db, { taskId, date: null, actorUserId: 'u1' });
    await setDueDate(db, { taskId, date: '2026-07-01', actorUserId: 'u1' });
    await setDueDate(db, { taskId, date: '2026-07-01', actorUserId: 'u1' });
    const kinds = (await listActivity(db, taskId)).map((a) => a.kind).filter((k) => k.startsWith('due'));
    expect(kinds).toEqual(['due_set']);
  });
  it('rejects impossible dates', async () => {
    const { db, taskId } = await setup();
    for (const bad of ['2026-13-40', '2026-02-30', '2026-7-1', 'tomorrow', '']) {
      await expect(setDueDate(db, { taskId, date: bad, actorUserId: 'u1' })).rejects.toBeInstanceOf(InvalidDueDateError);
    }
  });
  it('unknown task throws TaskNotFoundError', async () => {
    const { db } = await setup();
    await expect(setDueDate(db, { taskId: 'nope', date: null, actorUserId: 'u1' })).rejects.toBeInstanceOf(TaskNotFoundError);
  });
});
