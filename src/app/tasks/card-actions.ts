'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getDb } from '@/db';
import type { TaskStatus } from '@/db/schema';
import { getImageStorage } from '@/lib/images/storage';
import { requireBoardWriter } from '@/lib/session';
import { typedErrorMessage } from '@/lib/tasks/action-errors';
import { safeBack, withError } from '@/lib/tasks/card-nav';
import {
  addChecklistItem, deleteChecklistItem, moveChecklistItem, renameChecklistItem, setChecklistItemDone,
} from '@/lib/tasks/checklist';
import { addTaskComment, deleteTaskComment } from '@/lib/tasks/comments';
import { setDueDate } from '@/lib/tasks/due';
import { addAttachment, EmptyFileError, FileTooLargeError, MAX_FILE_BYTES, removeAttachment } from '@/lib/tasks/files/attachments';
import { assertLiveStandaloneTask } from '@/lib/tasks/guard';
import { addLabelToTask, createLabel, deleteLabel, removeLabelFromTask, updateLabel } from '@/lib/tasks/labels';
import { clearPlace, InvalidPlaceError, setPlaceFeature, setPlacePoint } from '@/lib/tasks/place';
import { clearTaskImage, moveTask, TaskNotFoundError, updateTaskDetails, updateTaskText } from '@/lib/tasks/service';

const STATUSES: TaskStatus[] = ['backlog', 'doing', 'done'];


const str = (f: FormData, k: string) => String(f.get(k) ?? '');

/**
 * Runs one card action. The gate is the first thing that happens (only `taskId` is read, to build its `next`);
 * the gate's redirect throws and is deliberately outside any try/catch. Then (R17) a given `taskId` must be a live,
 * standalone task — actions keyed by something else (`taskOptional`) may come without one. Typed service errors
 * become a redirect (called outside the try as well, so Next's redirect signal is never swallowed); unknown errors rethrow.
 */
async function run(
  formData: FormData,
  work: (ctx: { user: Awaited<ReturnType<typeof requireBoardWriter>>; taskId: string }) => Promise<void>,
  opts: { redirectOnSuccess?: boolean; taskOptional?: boolean } = {},
): Promise<void> {
  const rawTaskId = formData.get('taskId');
  const taskId = typeof rawTaskId === 'string' ? rawTaskId : '';
  const user = await requireBoardWriter(taskId ? `/tasks?card=${encodeURIComponent(taskId)}` : '/tasks');

  let failure: string | null = null;
  try {
    if (taskId) await assertLiveStandaloneTask(await getDb(), taskId);
    else if (!opts.taskOptional) throw new TaskNotFoundError();
    await work({ user, taskId });
  } catch (e) {
    failure = typedErrorMessage(e);
    if (failure === null) throw e;
  }
  // Panel forms carry `back` (the board URL with the card open and the current view/filters); it is validated.
  const back = safeBack(formData.get('back'), taskId);
  if (failure !== null) redirect(withError(back, failure));
  revalidatePath('/tasks');
  // Back to the clean URL, so a stale `?error=` from an earlier failed action disappears.
  // Board-level callers (kanban drag) opt out: they keep the board as it is.
  if (opts.redirectOnSuccess !== false) redirect(back);
}

export async function addChecklistItemAction(formData: FormData) {
  await run(formData, async ({ user, taskId }) => {
    await addChecklistItem(await getDb(), { taskId, text: str(formData, 'text'), actorUserId: user.id });
  });
}

export async function toggleChecklistItemAction(formData: FormData) {
  await run(formData, async ({ user }) => {
    await setChecklistItemDone(await getDb(), { itemId: str(formData, 'itemId'), done: str(formData, 'done') === 'true', actorUserId: user.id });
  }, { taskOptional: true });
}

export async function renameChecklistItemAction(formData: FormData) {
  await run(formData, async () => {
    await renameChecklistItem(await getDb(), { itemId: str(formData, 'itemId'), text: str(formData, 'text') });
  }, { taskOptional: true });
}

export async function moveChecklistItemAction(formData: FormData) {
  await run(formData, async () => {
    await moveChecklistItem(await getDb(), { itemId: str(formData, 'itemId'), toPosition: Number(str(formData, 'toPosition')) });
  }, { taskOptional: true });
}

export async function deleteChecklistItemAction(formData: FormData) {
  await run(formData, async () => {
    await deleteChecklistItem(await getDb(), str(formData, 'itemId'));
  }, { taskOptional: true });
}

export async function addCommentAction(formData: FormData) {
  await run(formData, async ({ user, taskId }) => {
    await addTaskComment(await getDb(), { taskId, authorUserId: user.id, body: str(formData, 'body') });
  });
}

export async function deleteCommentAction(formData: FormData) {
  await run(formData, async ({ user }) => {
    await deleteTaskComment(await getDb(), { commentId: str(formData, 'commentId'), actor: { id: user.id, roles: user.roles } });
  }, { taskOptional: true });
}

export async function createLabelAction(formData: FormData) {
  await run(formData, async ({ user }) => {
    await createLabel(await getDb(), { name: str(formData, 'name'), color: str(formData, 'color'), createdByUserId: user.id });
  }, { taskOptional: true });
}

export async function updateLabelAction(formData: FormData) {
  await run(formData, async () => {
    const name = formData.get('name');
    const color = formData.get('color');
    await updateLabel(await getDb(), {
      labelId: str(formData, 'labelId'),
      ...(typeof name === 'string' ? { name } : {}),
      ...(typeof color === 'string' ? { color } : {}),
    });
  }, { taskOptional: true });
}

export async function deleteLabelAction(formData: FormData) {
  await run(formData, async ({ user }) => {
    await deleteLabel(await getDb(), { labelId: str(formData, 'labelId'), actor: { id: user.id, roles: user.roles } });
  }, { taskOptional: true });
}

export async function toggleLabelOnTaskAction(formData: FormData) {
  await run(formData, async ({ user, taskId }) => {
    const i = { taskId, labelId: str(formData, 'labelId'), actorUserId: user.id };
    if (str(formData, 'on') === 'true') await addLabelToTask(await getDb(), i);
    else await removeLabelFromTask(await getDb(), i);
  });
}

export async function setDueDateAction(formData: FormData) {
  await run(formData, async ({ user, taskId }) => {
    const date = str(formData, 'date').trim();
    await setDueDate(await getDb(), { taskId, date: date === '' ? null : date, actorUserId: user.id });
  });
}

export async function setPlaceAction(formData: FormData) {
  await run(formData, async ({ user, taskId }) => {
    const mode = str(formData, 'mode');
    const db = await getDb();
    if (mode === 'feature') {
      await setPlaceFeature(db, { taskId, featureId: str(formData, 'featureId'), actorUserId: user.id });
    } else if (mode === 'point') {
      const lonRaw = str(formData, 'lon').trim();
      const latRaw = str(formData, 'lat').trim();
      const lon = Number(lonRaw);
      const lat = Number(latRaw);
      if (!lonRaw || !latRaw || !Number.isFinite(lon) || !Number.isFinite(lat)) {
        throw new InvalidPlaceError('The point needs a numeric longitude and latitude');
      }
      await setPlacePoint(db, { taskId, name: str(formData, 'name'), lon, lat, actorUserId: user.id });
    } else if (mode === 'clear') {
      await clearPlace(db, { taskId, actorUserId: user.id });
    }
  });
}

export async function uploadAttachmentAction(formData: FormData) {
  await run(formData, async ({ user, taskId }) => {
    const file = formData.get('file');
    if (!(file instanceof File) || file.size === 0) throw new EmptyFileError();
    // Checked before the bytes are read, so an oversized upload is never buffered here.
    if (file.size > MAX_FILE_BYTES) throw new FileTooLargeError();
    const bytes = Buffer.from(await file.arrayBuffer());
    await addAttachment(await getDb(), getImageStorage(), {
      taskId,
      file: { name: file.name, bytes, declaredType: file.type },
      actorUserId: user.id,
    });
  });
}

export async function removeAttachmentAction(formData: FormData) {
  await run(formData, async ({ user }) => {
    await removeAttachment(await getDb(), getImageStorage(), { attachmentId: str(formData, 'attachmentId'), actorUserId: user.id });
  }, { taskOptional: true });
}

export async function moveTaskAction(formData: FormData) {
  await run(formData, async ({ user, taskId }) => {
    const status = str(formData, 'status') as TaskStatus;
    if (!STATUSES.includes(status)) return;
    const after = str(formData, 'afterTaskId');
    await moveTask(await getDb(), { taskId, status, afterTaskId: after === '' ? null : after, actorUserId: user.id });
  }, { redirectOnSuccess: false });
}

export async function updateTaskTextAction(formData: FormData) {
  await run(formData, async ({ user, taskId }) => {
    await updateTaskText(await getDb(), { taskId, description: str(formData, 'description'), actorUserId: user.id });
  });
}

export async function updateTaskDetailsAction(formData: FormData) {
  await run(formData, async ({ user, taskId }) => {
    await updateTaskDetails(await getDb(), { taskId, details: str(formData, 'details'), actorUserId: user.id });
  });
}

export async function removeLegacyImageAction(formData: FormData) {
  await run(formData, async ({ user, taskId }) => {
    await clearTaskImage(await getDb(), { taskId, actorUserId: user.id });
  });
}
