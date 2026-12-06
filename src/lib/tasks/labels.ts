import { randomUUID } from 'node:crypto';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { Role, TaskLabel } from '@/db/schema';
import { hasAnyRole } from '@/lib/session';
import { recordActivity } from './activity';
import { TaskNotFoundError } from './service';

export class LabelNotFoundError extends Error {
  constructor(message = 'Label not found') { super(message); this.name = 'LabelNotFoundError'; }
}

export class LabelForbiddenError extends Error {
  constructor(message = 'Only the creator or an admin can delete this label') { super(message); this.name = 'LabelForbiddenError'; }
}

export class LabelNameTakenError extends Error {
  constructor(message = 'A label with that name already exists') { super(message); this.name = 'LabelNameTakenError'; }
}

export class InvalidLabelError extends Error {
  constructor(message = 'Invalid label') { super(message); this.name = 'InvalidLabelError'; }
}

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const MAX_NAME = 30;

function checkName(raw: string): string {
  const name = raw.trim();
  if (name.length < 1 || name.length > MAX_NAME) throw new InvalidLabelError(`Label name must be 1-${MAX_NAME} characters`);
  return name;
}

function checkColor(color: string): string {
  if (!COLOR_RE.test(color)) throw new InvalidLabelError('Label colour must be a #rrggbb hex value');
  return color;
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

async function assertNameFree(tx: Tx, name: string, exceptLabelId?: string): Promise<void> {
  const same = sql`lower(${schema.taskLabel.name}) = lower(${name})`;
  const [hit] = await tx.select({ id: schema.taskLabel.id }).from(schema.taskLabel)
    .where(exceptLabelId ? and(same, ne(schema.taskLabel.id, exceptLabelId)) : same);
  if (hit) throw new LabelNameTakenError();
}

export async function createLabel(db: Db, i: { name: string; color: string; createdByUserId: string }): Promise<TaskLabel> {
  const name = checkName(i.name);
  const color = checkColor(i.color);
  return db.transaction(async (tx) => {
    await assertNameFree(tx, name);
    const [row] = await tx.insert(schema.taskLabel).values({
      id: randomUUID(), name, color, createdByUserId: i.createdByUserId,
    }).returning();
    return row;
  });
}

export async function updateLabel(db: Db, i: { labelId: string; name?: string; color?: string }): Promise<TaskLabel> {
  const name = i.name === undefined ? undefined : checkName(i.name);
  const color = i.color === undefined ? undefined : checkColor(i.color);
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(schema.taskLabel).where(eq(schema.taskLabel.id, i.labelId));
    if (!cur) throw new LabelNotFoundError();
    if (name !== undefined) await assertNameFree(tx, name, i.labelId);
    const patch: Partial<Pick<TaskLabel, 'name' | 'color'>> = {};
    if (name !== undefined) patch.name = name;
    if (color !== undefined) patch.color = color;
    if (Object.keys(patch).length === 0) return cur;
    const [row] = await tx.update(schema.taskLabel).set(patch).where(eq(schema.taskLabel.id, i.labelId)).returning();
    return row;
  });
}

/** Creator may delete their label; `admin` may delete any. Assignments go via FK cascade. */
export async function deleteLabel(db: Db, i: { labelId: string; actor: { id: string; roles: Role[] } }): Promise<void> {
  const [label] = await db.select().from(schema.taskLabel).where(eq(schema.taskLabel.id, i.labelId));
  if (!label) throw new LabelNotFoundError();
  if (label.createdByUserId !== i.actor.id && !hasAnyRole(i.actor, ['admin'])) throw new LabelForbiddenError();
  await db.delete(schema.taskLabel).where(eq(schema.taskLabel.id, i.labelId));
}

export async function listLabels(db: Db): Promise<TaskLabel[]> {
  return db.select().from(schema.taskLabel)
    .orderBy(asc(sql`lower(${schema.taskLabel.name})`), asc(schema.taskLabel.id));
}

async function loadTaskAndLabel(tx: Tx, taskId: string, labelId: string): Promise<TaskLabel> {
  const [t] = await tx.select({ id: schema.task.id }).from(schema.task).where(eq(schema.task.id, taskId));
  if (!t) throw new TaskNotFoundError();
  const [label] = await tx.select().from(schema.taskLabel).where(eq(schema.taskLabel.id, labelId));
  if (!label) throw new LabelNotFoundError();
  return label;
}

export async function addLabelToTask(db: Db, i: { taskId: string; labelId: string; actorUserId: string }): Promise<void> {
  await db.transaction(async (tx) => {
    const label = await loadTaskAndLabel(tx, i.taskId, i.labelId);
    const inserted = await tx.insert(schema.taskLabelAssignment)
      .values({ taskId: i.taskId, labelId: i.labelId })
      .onConflictDoNothing()
      .returning();
    if (inserted.length === 0) return;
    await recordActivity(tx as unknown as Db, {
      taskId: i.taskId, actorUserId: i.actorUserId, kind: 'label_added', detail: { labelId: label.id, name: label.name },
    });
  });
}

export async function removeLabelFromTask(db: Db, i: { taskId: string; labelId: string; actorUserId: string }): Promise<void> {
  await db.transaction(async (tx) => {
    const label = await loadTaskAndLabel(tx, i.taskId, i.labelId);
    const removed = await tx.delete(schema.taskLabelAssignment)
      .where(and(eq(schema.taskLabelAssignment.taskId, i.taskId), eq(schema.taskLabelAssignment.labelId, i.labelId)))
      .returning();
    if (removed.length === 0) return;
    await recordActivity(tx as unknown as Db, {
      taskId: i.taskId, actorUserId: i.actorUserId, kind: 'label_removed', detail: { labelId: label.id, name: label.name },
    });
  });
}
