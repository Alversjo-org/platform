import { eq } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { Task } from '@/db/schema';
import { recordActivity } from './activity';
import { TaskNotFoundError } from './service';

export class InvalidDueDateError extends Error {
  constructor(message = 'Due date must be a valid YYYY-MM-DD date') { super(message); this.name = 'InvalidDueDateError'; }
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

/** Day number (days since epoch) of a YYYY-MM-DD string, or null if it is not a real calendar date. */
function dayNumber(date: string): number | null {
  const m = DATE_RE.exec(date);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return ms / DAY_MS;
}

const stockholmDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit',
});

/** 'none' without a date; 'overdue' before today (Stockholm); 'soon' today..+7 days inclusive; else 'plain'. */
export function dueState(dueDate: string | null, now: Date): 'none' | 'plain' | 'soon' | 'overdue' {
  if (dueDate === null) return 'none';
  const due = dayNumber(dueDate);
  const today = dayNumber(stockholmDay.format(now));
  if (due === null || today === null) return 'none';
  const diff = due - today;
  if (diff < 0) return 'overdue';
  return diff <= 7 ? 'soon' : 'plain';
}

export async function setDueDate(db: Db, i: { taskId: string; date: string | null; actorUserId: string }): Promise<Task> {
  if (i.date !== null && dayNumber(i.date) === null) throw new InvalidDueDateError();
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(schema.task).where(eq(schema.task.id, i.taskId));
    if (!cur) throw new TaskNotFoundError();
    if (cur.dueDate === i.date) return cur;
    const [row] = await tx.update(schema.task).set({ dueDate: i.date }).where(eq(schema.task.id, i.taskId)).returning();
    await recordActivity(tx as unknown as Db, {
      taskId: i.taskId, actorUserId: i.actorUserId,
      kind: i.date === null ? 'due_cleared' : 'due_set',
      detail: i.date === null ? { from: cur.dueDate } : { date: i.date, from: cur.dueDate },
    });
    return row;
  });
}
