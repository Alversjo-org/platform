'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getDb } from '@/db';
import type { TaskStatus } from '@/db/schema';
import { requireBoardWriter } from '@/lib/session';
import { typedErrorMessage } from '@/lib/tasks/action-errors';
import { safeBack, withError } from '@/lib/tasks/card-nav';
import { claimTask, createTask, deleteTask, releaseTask, restoreTask, updateTaskStatus } from '@/lib/tasks/service';

const STATUSES: TaskStatus[] = ['backlog', 'doing', 'done'];

type BoardUser = Awaited<ReturnType<typeof requireBoardWriter>>;

/**
 * Runs one board action. Only `taskId` and `back` are read before the gate, to build its `next`: a form that carries
 * `back` (the card panel, the list, the new-task form) returns there after consent, after success and with a typed
 * error (`?error=`); `back` is validated by `safeBack` (falls back to the card URL). A form without `back` gates with
 * `/tasks`, stays put on success and lands on `/tasks?error=` on a typed error. The gate's redirect and our own
 * redirects are outside the try, so Next's redirect signal is never swallowed; unknown errors rethrow.
 */
async function run(formData: FormData, work: (user: BoardUser, taskId: string) => Promise<void>): Promise<void> {
  const rawTaskId = formData.get('taskId');
  const taskId = typeof rawTaskId === 'string' ? rawTaskId : '';
  const rawBack = formData.get('back');
  const back = typeof rawBack === 'string' ? safeBack(rawBack, taskId) : null;
  const user = await requireBoardWriter(back ?? '/tasks');

  let failure: string | null = null;
  try {
    await work(user, taskId);
  } catch (e) {
    failure = typedErrorMessage(e);
    if (failure === null) throw e;
  }
  if (failure !== null) redirect(withError(back ?? '/tasks', failure));
  revalidatePath('/tasks');
  // Back to the clean URL, so a stale `?error=` from an earlier failed action disappears.
  if (back !== null) redirect(back);
}

export async function createTaskAction(formData: FormData) {
  await run(formData, async (user) => {
    const description = String(formData.get('description') ?? '').trim();
    if (!description) return;
    // Self-service only: a task is either mine or unassigned, whatever else the form says.
    const assignToMe = formData.get('assignToMe') === 'on';
    // New photos and files go through the card's attachments (R18); the legacy image field is gone.
    await createTask(await getDb(), { description, createdByUserId: user.id, assigneeUserId: assignToMe ? user.id : null });
  });
}

export async function updateTaskStatusAction(formData: FormData) {
  await run(formData, async (user, taskId) => {
    const status = String(formData.get('status')) as TaskStatus;
    if (!STATUSES.includes(status)) return;
    await updateTaskStatus(await getDb(), { taskId, status, actorUserId: user.id });
  });
}

export async function claimTaskAction(formData: FormData) {
  await run(formData, async (user, taskId) => {
    await claimTask(await getDb(), { taskId, userId: user.id });
  });
}

export async function releaseTaskAction(formData: FormData) {
  await run(formData, async (user, taskId) => {
    await releaseTask(await getDb(), { taskId, userId: user.id });
  });
}

/** From the card panel, `back` is the board WITHOUT the card open (view and filters kept). */
export async function deleteTaskAction(formData: FormData) {
  await run(formData, async (user, taskId) => {
    await deleteTask(await getDb(), { taskId, userId: user.id });
  });
}

export async function restoreTaskAction(formData: FormData) {
  await run(formData, async (user, taskId) => {
    await restoreTask(await getDb(), taskId, user.id);
  });
}
