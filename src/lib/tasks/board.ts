import { and, asc, desc, eq, exists, inArray, isNull, isNotNull, ne, sql, type SQL } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { Task, TaskLabel } from '@/db/schema';
import { FEATURE_KINDS } from '@/lib/map/feature-kinds';
import { dueState } from './due';
import { listLabels } from './labels';

export type BoardFilters = {
  mine?: boolean;
  unassigned?: boolean;
  place?: string;
  label?: string;
  due?: 'overdue' | 'week';
  q?: string;
  view: 'kanban' | 'list';
  group: 'status' | 'place';
  showAllDone?: boolean;
};

/** A card as the board shows it: the task without its `details` text (only whether it has some). */
export type BoardCard = Omit<Task, 'details'> & {
  hasDetails: boolean;
  labels: TaskLabel[];
  checklistDone: number;
  checklistTotal: number;
  commentCount: number;
  attachmentCount: number;
  dueState: 'none' | 'plain' | 'soon' | 'overdue';
  placeLabel: string | null;
};

const DONE_LIMIT = 30;
const Q_MAX = 100;

type Params = Record<string, string | string[] | undefined>;

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}
const flag = (v: string | string[] | undefined) => ['1', 'true'].includes(first(v) ?? '');
const text = (v: string | string[] | undefined, max = 200) => (first(v) ?? '').trim().slice(0, max);

export function parseBoardFilters(sp: Params): BoardFilters {
  const f: BoardFilters = { view: 'kanban', group: 'status' };
  const view = first(sp.view);
  // `view=map` (old links) falls back to the default: the Map tab links to `/map?layers=tasks` instead.
  if (view === 'list') f.view = view;
  if (first(sp.group) === 'place') f.group = 'place';
  if (flag(sp.mine)) f.mine = true;
  if (flag(sp.unassigned)) f.unassigned = true;
  if (flag(sp.all)) f.showAllDone = true;
  const place = text(sp.place); if (place) f.place = place;
  const label = text(sp.label); if (label) f.label = label;
  const due = first(sp.due); if (due === 'overdue' || due === 'week') f.due = due;
  const q = text(sp.q, Q_MAX); if (q) f.q = q;
  return f;
}

export function boardHref(f: BoardFilters, card?: string): string {
  const p = new URLSearchParams();
  if (f.view !== 'kanban') p.set('view', f.view);
  if (f.group !== 'status') p.set('group', f.group);
  if (f.mine) p.set('mine', '1');
  if (f.unassigned) p.set('unassigned', '1');
  if (f.place) p.set('place', f.place);
  if (f.label) p.set('label', f.label);
  if (f.due) p.set('due', f.due);
  if (f.q) p.set('q', f.q);
  if (f.showAllDone) p.set('all', '1');
  if (card) p.set('card', card);
  const qs = p.toString();
  return qs ? `/tasks?${qs}` : '/tasks';
}

const stockholmDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit',
});

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const t = schema.task;
const f = schema.mapFeature;

/** SQL form of R7: feature name, else the task's place name, else the feature kind's label; dropped point = placeName. */
const kindLabelSql = sql`case ${f.kind} ${sql.join(
  Object.entries(FEATURE_KINDS).map(([k, v]) => sql`when ${k} then ${v.label}`), sql` `)} end`;
export const placeLabelSql = sql<string | null>`case when ${f.id} is not null
  then coalesce(nullif(${f.name}, ''), nullif(${t.placeName}, ''), ${kindLabelSql})
  else nullif(${t.placeName}, '') end`;

function baseWhere(fl: BoardFilters, viewerId: string, now: Date, withPlace: boolean): SQL[] {
  const w: SQL[] = [isNull(t.deletedAt), isNull(t.projectId)];
  if (fl.mine) w.push(eq(t.assigneeUserId, viewerId));
  if (fl.unassigned) w.push(isNull(t.assigneeUserId));
  if (fl.label) {
    w.push(exists(
      sql`(select 1 from ${schema.taskLabelAssignment} a where a.task_id = ${t.id} and a.label_id = ${fl.label})`,
    ));
  }
  if (fl.q) w.push(sql`${t.description} ilike ${'%' + escapeLike(fl.q) + '%'} escape '\\'`);
  if (fl.due) {
    const today = stockholmDay.format(now);
    w.push(ne(t.status, 'done'), isNotNull(t.dueDate));
    if (fl.due === 'overdue') w.push(sql`${t.dueDate} < ${today}::date`);
    else w.push(sql`${t.dueDate} >= ${today}::date and ${t.dueDate} <= ${today}::date + 7`);
  }
  if (withPlace && fl.place) w.push(sql`lower(${placeLabelSql}) = lower(${fl.place})`);
  return w;
}

export async function getBoard(
  db: Db, fl: BoardFilters, viewerId: string, now: Date,
): Promise<{ cards: BoardCard[]; doneHidden: number; places: string[]; labels: TaskLabel[] }> {
  const where = baseWhere(fl, viewerId, now, true);

  const select = {
    task: t,
    placeLabel: placeLabelSql,
    checklistDone: sql<number>`(select count(*) from ${schema.taskChecklistItem} c where c.task_id = ${t.id} and c.done)`.mapWith(Number),
    checklistTotal: sql<number>`(select count(*) from ${schema.taskChecklistItem} c where c.task_id = ${t.id})`.mapWith(Number),
    commentCount: sql<number>`(select count(*) from ${schema.taskComment} c where c.task_id = ${t.id})`.mapWith(Number),
    attachmentCount: sql<number>`(select count(*) from ${schema.taskAttachment} c where c.task_id = ${t.id})`.mapWith(Number),
  };
  const order = [asc(t.rank), asc(t.createdAt), asc(t.id)];

  const open = await db.select(select).from(t).leftJoin(f, eq(t.placeFeatureId, f.id))
    .where(and(...where, ne(t.status, 'done'))).orderBy(...order);

  const doneQuery = db.select(select).from(t).leftJoin(f, eq(t.placeFeatureId, f.id))
    .where(and(...where, eq(t.status, 'done')));
  const [doneRows, [{ n: doneTotal }]] = await Promise.all([
    fl.showAllDone
      ? doneQuery.orderBy(...order)
      : doneQuery.orderBy(desc(t.updatedAt), desc(t.id)).limit(DONE_LIMIT),
    db.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(t).leftJoin(f, eq(t.placeFeatureId, f.id))
      .where(and(...where, eq(t.status, 'done'))),
  ]);
  if (!fl.showAllDone) {
    doneRows.sort((a, b) => a.task.rank - b.task.rank || +a.task.createdAt - +b.task.createdAt || (a.task.id < b.task.id ? -1 : 1));
  }
  const rows = [...open, ...doneRows];

  const labelsByTask = new Map<string, TaskLabel[]>();
  if (rows.length) {
    const ls = await db.select({ taskId: schema.taskLabelAssignment.taskId, label: schema.taskLabel })
      .from(schema.taskLabelAssignment)
      .innerJoin(schema.taskLabel, eq(schema.taskLabel.id, schema.taskLabelAssignment.labelId))
      .where(inArray(schema.taskLabelAssignment.taskId, rows.map((r) => r.task.id)))
      .orderBy(asc(sql`lower(${schema.taskLabel.name})`), asc(schema.taskLabel.id));
    for (const l of ls) {
      const arr = labelsByTask.get(l.taskId) ?? [];
      arr.push(l.label);
      labelsByTask.set(l.taskId, arr);
    }
  }

  const placeRows = await db.selectDistinct({ label: placeLabelSql }).from(t).leftJoin(f, eq(t.placeFeatureId, f.id))
    .where(and(...baseWhere(fl, viewerId, now, false)));
  const places = placeRows.map((r) => r.label).filter((l): l is string => !!l).sort((a, b) => a.localeCompare(b));

  const cards: BoardCard[] = rows.map(({ task: { details, ...task }, ...r }) => ({
    ...task,
    hasDetails: details !== null,
    labels: labelsByTask.get(task.id) ?? [],
    checklistDone: r.checklistDone,
    checklistTotal: r.checklistTotal,
    commentCount: r.commentCount,
    attachmentCount: r.attachmentCount,
    dueState: task.status === 'done' ? 'none' : dueState(task.dueDate, now),
    placeLabel: r.placeLabel,
  }));

  return { cards, doneHidden: doneTotal - doneRows.length, places, labels: await listLabels(db) };
}
