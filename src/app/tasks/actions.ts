'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { getDb } from '@/db';
import type { TaskStatus } from '@/db/schema';
import { getImageStorage } from '@/lib/images/storage';
import { prepareImageUpload } from '@/lib/images/resize';
import { requirePaidMember, requirePublicMember } from '@/lib/session';
import { claimTask, createTask, deleteTask, releaseTask, restoreTask, updateTaskStatus } from '@/lib/tasks/service';

const STATUSES: TaskStatus[] = ['backlog', 'doing', 'done'];
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export async function createTaskAction(formData: FormData) {
  const user = await requirePaidMember();
  const description = String(formData.get('description') ?? '').trim();
  if (!description) return;
  // Self-service only: a task is either mine or unassigned, whatever else the form says.
  const assignToMe = formData.get('assignToMe') === 'on';
  if (assignToMe) await requirePublicMember(user, 'tasks', '/tasks'); // taking a task shows your name on it

  let imageUrl: string | null = null;
  const file = formData.get('image');
  if (file instanceof File && file.size > 0 && file.size <= MAX_IMAGE_BYTES) {
    const { buffer, contentType } = await prepareImageUpload(Buffer.from(await file.arrayBuffer()));
    imageUrl = await getImageStorage().put(`tasks/${randomUUID()}.webp`, buffer, contentType);
  }

  await createTask(await getDb(), {
    description,
    createdByUserId: user.id,
    assigneeUserId: assignToMe ? user.id : null,
    imageUrl,
  });
  revalidatePath('/tasks');
}

export async function updateTaskStatusAction(formData: FormData) {
  const user = await requirePaidMember();
  const status = String(formData.get('status')) as TaskStatus;
  if (!STATUSES.includes(status)) return;
  await updateTaskStatus(await getDb(), { taskId: String(formData.get('taskId')), status, actorUserId: user.id });
  revalidatePath('/tasks');
}

export async function claimTaskAction(formData: FormData) {
  const user = await requirePaidMember();
  await requirePublicMember(user, 'tasks', '/tasks');
  await claimTask(await getDb(), { taskId: String(formData.get('taskId')), userId: user.id });
  revalidatePath('/tasks');
}

export async function releaseTaskAction(formData: FormData) {
  const user = await requirePaidMember();
  await releaseTask(await getDb(), { taskId: String(formData.get('taskId')), userId: user.id });
  revalidatePath('/tasks');
}

export async function deleteTaskAction(formData: FormData) {
  const user = await requirePaidMember();
  await deleteTask(await getDb(), { taskId: String(formData.get('taskId')), userId: user.id });
  revalidatePath('/tasks');
}

export async function restoreTaskAction(formData: FormData) {
  const user = await requirePaidMember();
  await restoreTask(await getDb(), String(formData.get('taskId')), user.id);
  revalidatePath('/tasks');
}
