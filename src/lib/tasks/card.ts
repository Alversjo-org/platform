import { asc, eq } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { Task, TaskActivity, TaskAttachment, TaskChecklistItem, TaskLabel } from '@/db/schema';
import { FEATURE_KINDS, type FeatureKind } from '@/lib/map/feature-kinds';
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

/** Everything the card panel shows. Null when the id does not exist; deleted tasks are returned. */
export async function getCardDetail(db: Db, taskId: string): Promise<CardDetail | null> {
  const [row] = await db.select({ task: schema.task, featureName: schema.mapFeature.name, featureKind: schema.mapFeature.kind })
    .from(schema.task)
    .leftJoin(schema.mapFeature, eq(schema.task.placeFeatureId, schema.mapFeature.id))
    .where(eq(schema.task.id, taskId));
  if (!row) return null;

  // Same rule as board.ts: feature name, else the task's place name, else the feature kind's label.
  const { task } = row;
  let placeLabel: string | null;
  if (task.placeFeatureId && row.featureKind) {
    placeLabel = row.featureName || task.placeName || (FEATURE_KINDS[row.featureKind as FeatureKind]?.label ?? null);
  } else {
    placeLabel = task.placeName || null;
  }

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
