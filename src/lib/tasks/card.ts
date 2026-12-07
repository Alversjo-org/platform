import { and, asc, eq, isNull } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { Task, TaskActivity, TaskAttachment, TaskChecklistItem, TaskLabel } from '@/db/schema';
import { placeLabelSql } from './board';
import { listActivity } from './activity';
import { listChecklist } from './checklist';
import { listTaskComments } from './comments';
import { listLabels } from './labels';

export type CardComment = Awaited<ReturnType<typeof listTaskComments>>[number];

export type CardDetail = {
  /** The task row, deleted or not (`deletedAt` / `deletedByUserId` tell). */
  task: Task;
  labels: TaskLabel[];
  placeLabel: string | null;
  checklist: TaskChecklistItem[];
  comments: CardComment[];
  attachments: TaskAttachment[];
  activity: TaskActivity[];
  allLabels: TaskLabel[];
};

/** Everything the card panel shows. Null when the id does not exist or is a project sub-task (R17); deleted tasks are returned. */
export async function getCardDetail(db: Db, taskId: string): Promise<CardDetail | null> {
  const [row] = await db.select({ task: schema.task, placeLabel: placeLabelSql })
    .from(schema.task)
    .leftJoin(schema.mapFeature, eq(schema.task.placeFeatureId, schema.mapFeature.id))
    .where(and(eq(schema.task.id, taskId), isNull(schema.task.projectId)));
  if (!row) return null;
  const { task, placeLabel } = row;

  const [labels, checklist, comments, attachments, activity, allLabels] = await Promise.all([
    db.select({ label: schema.taskLabel }).from(schema.taskLabelAssignment)
      .innerJoin(schema.taskLabel, eq(schema.taskLabel.id, schema.taskLabelAssignment.labelId))
      .where(eq(schema.taskLabelAssignment.taskId, taskId))
      .then((rs) => rs.map((r) => r.label).sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id))),
    listChecklist(db, taskId),
    listTaskComments(db, taskId),
    db.select().from(schema.taskAttachment).where(eq(schema.taskAttachment.taskId, taskId))
      .orderBy(asc(schema.taskAttachment.createdAt), asc(schema.taskAttachment.id)),
    listActivity(db, taskId),
    listLabels(db),
  ]);
  return { task, labels, placeLabel, checklist, comments, attachments, activity, allLabels };
}
