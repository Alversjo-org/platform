import { beforeEach, describe, expect, it, vi } from 'vitest';

const SENTINEL = new Error('SENTINEL_CONSENT_REDIRECT');
const REDIRECT = new Error('NEXT_REDIRECT_TEST');
const getDb = vi.fn(async () => ({ db: true }));
const storage = { put: vi.fn() };
const getImageStorage = vi.fn(() => storage);
const user = { id: 'u1', email: 'u@example.org', roles: ['member'] };

const { mockFns } = vi.hoisted(() => ({ mockFns: <T extends Record<string, unknown>>(actual: T, names: string[]) => {
  const out: Record<string, unknown> = { ...actual };
  for (const n of names) out[n] = vi.fn(async () => undefined);
  return out;
} }));

vi.mock('@/lib/session', () => ({ requireBoardWriter: vi.fn() }));
vi.mock('@/db', () => ({ getDb: () => getDb(), schema: {} }));
vi.mock('@/lib/images/storage', () => ({ getImageStorage: () => getImageStorage() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: vi.fn((u: string) => { REDIRECT.message = u; throw REDIRECT; }) }));

vi.mock('@/lib/tasks/checklist', async (o) => mockFns(await o<Record<string, unknown>>(), ['addChecklistItem', 'setChecklistItemDone', 'renameChecklistItem', 'moveChecklistItem', 'deleteChecklistItem']));
vi.mock('@/lib/tasks/comments', async (o) => mockFns(await o<Record<string, unknown>>(), ['addTaskComment', 'deleteTaskComment']));
vi.mock('@/lib/tasks/labels', async (o) => mockFns(await o<Record<string, unknown>>(), ['createLabel', 'updateLabel', 'deleteLabel', 'addLabelToTask', 'removeLabelFromTask']));
vi.mock('@/lib/tasks/due', async (o) => mockFns(await o<Record<string, unknown>>(), ['setDueDate']));
vi.mock('@/lib/tasks/place', async (o) => mockFns(await o<Record<string, unknown>>(), ['setPlaceFeature', 'setPlacePoint', 'clearPlace']));
vi.mock('@/lib/tasks/files/attachments', async (o) => mockFns(await o<Record<string, unknown>>(), ['addAttachment', 'removeAttachment']));
vi.mock('@/lib/tasks/service', async (o) => mockFns(await o<Record<string, unknown>>(), ['moveTask', 'updateTaskText', 'updateTaskDetails', 'clearTaskImage']));
vi.mock('@/lib/tasks/guard', () => ({ assertLiveStandaloneTask: vi.fn(async () => ({ id: 't1' })) }));

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { requireBoardWriter } from '@/lib/session';
import * as checklist from '@/lib/tasks/checklist';
import * as comments from '@/lib/tasks/comments';
import * as labels from '@/lib/tasks/labels';
import * as due from '@/lib/tasks/due';
import * as place from '@/lib/tasks/place';
import * as attachments from '@/lib/tasks/files/attachments';
import * as service from '@/lib/tasks/service';
import { assertLiveStandaloneTask } from '@/lib/tasks/guard';
import { MAX_FILE_BYTES } from '@/lib/tasks/files/attachments';
import * as A from './card-actions';

const fd = (o: Record<string, string | File>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const file = () => new File([new Uint8Array([1, 2, 3])], 'a.txt', { type: 'text/plain' });

type Case = [string, (f: FormData) => Promise<void>, Record<string, string | File>, unknown];
const cases: Case[] = [
  ['addChecklistItemAction', A.addChecklistItemAction, { taskId: 't1', text: 'x' }, checklist.addChecklistItem],
  ['toggleChecklistItemAction', A.toggleChecklistItemAction, { taskId: 't1', itemId: 'i1', done: 'true' }, checklist.setChecklistItemDone],
  ['renameChecklistItemAction', A.renameChecklistItemAction, { taskId: 't1', itemId: 'i1', text: 'y' }, checklist.renameChecklistItem],
  ['moveChecklistItemAction', A.moveChecklistItemAction, { taskId: 't1', itemId: 'i1', toPosition: '2' }, checklist.moveChecklistItem],
  ['deleteChecklistItemAction', A.deleteChecklistItemAction, { taskId: 't1', itemId: 'i1' }, checklist.deleteChecklistItem],
  ['addCommentAction', A.addCommentAction, { taskId: 't1', body: 'hi' }, comments.addTaskComment],
  ['deleteCommentAction', A.deleteCommentAction, { taskId: 't1', commentId: 'c1' }, comments.deleteTaskComment],
  ['createLabelAction', A.createLabelAction, { taskId: 't1', name: 'L', color: '#ff0000' }, labels.createLabel],
  ['updateLabelAction', A.updateLabelAction, { taskId: 't1', labelId: 'l1', name: 'L2' }, labels.updateLabel],
  ['deleteLabelAction', A.deleteLabelAction, { taskId: 't1', labelId: 'l1' }, labels.deleteLabel],
  ['toggleLabelOnTaskAction', A.toggleLabelOnTaskAction, { taskId: 't1', labelId: 'l1', on: 'true' }, labels.addLabelToTask],
  ['setDueDateAction', A.setDueDateAction, { taskId: 't1', date: '2026-12-24' }, due.setDueDate],
  ['setPlaceAction(feature)', A.setPlaceAction, { taskId: 't1', mode: 'feature', featureId: 'f1' }, place.setPlaceFeature],
  ['setPlaceAction(point)', A.setPlaceAction, { taskId: 't1', mode: 'point', name: 'Dock', lon: '15.1', lat: '56.2' }, place.setPlacePoint],
  ['setPlaceAction(clear)', A.setPlaceAction, { taskId: 't1', mode: 'clear' }, place.clearPlace],
  ['uploadAttachmentAction', A.uploadAttachmentAction, { taskId: 't1', file: file() }, attachments.addAttachment],
  ['removeAttachmentAction', A.removeAttachmentAction, { taskId: 't1', attachmentId: 'a1' }, attachments.removeAttachment],
  ['moveTaskAction', A.moveTaskAction, { taskId: 't1', status: 'doing', afterTaskId: 't0' }, service.moveTask],
  ['removeLegacyImageAction', A.removeLegacyImageAction, { taskId: 't1' }, service.clearTaskImage],
  ['updateTaskTextAction', A.updateTaskTextAction, { taskId: 't1', description: 'New' }, service.updateTaskText],
  ['updateTaskDetailsAction', A.updateTaskDetailsAction, { taskId: 't1', details: 'More' }, service.updateTaskDetails],
];

const allServiceFns = () => [
  checklist.addChecklistItem, checklist.setChecklistItemDone, checklist.renameChecklistItem, checklist.moveChecklistItem,
  checklist.deleteChecklistItem, comments.addTaskComment, comments.deleteTaskComment, labels.createLabel, labels.updateLabel,
  labels.deleteLabel, labels.addLabelToTask, labels.removeLabelFromTask, due.setDueDate, place.setPlaceFeature,
  place.setPlacePoint, place.clearPlace, attachments.addAttachment, attachments.removeAttachment, service.moveTask, service.updateTaskText,
  service.updateTaskDetails, service.clearTaskImage,
];

beforeEach(() => {
  vi.clearAllMocks();
});

const done = (p: Promise<void>) => p.catch((e) => { if (e !== REDIRECT) throw e; });

describe('private user (gate throws)', () => {
  beforeEach(() => { vi.mocked(requireBoardWriter).mockRejectedValue(SENTINEL); });

  it.each(cases)('%s propagates the gate error and touches nothing', async (_n, action, data) => {
    await expect(action(fd(data))).rejects.toBe(SENTINEL);
    for (const fn of allServiceFns()) expect(fn).not.toHaveBeenCalled();
    expect(getDb).not.toHaveBeenCalled();
    expect(getImageStorage).not.toHaveBeenCalled();
    expect(assertLiveStandaloneTask).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('exports exactly the actions that are tested', () => {
    const exported = Object.keys(A).sort();
    const tested = [...new Set(cases.map((c) => c[0].replace(/\(.*\)/, '')))].sort();
    expect(exported).toEqual(tested);
  });

  it('encodes a hostile taskId in the gate next', async () => {
    await expect(A.addCommentAction(fd({ taskId: 'a&b?c#d', body: 'x' }))).rejects.toBe(SENTINEL);
    expect(requireBoardWriter).toHaveBeenCalledWith('/tasks?card=a%26b%3Fc%23d');
  });

  it('falls back to /tasks without a taskId', async () => {
    await expect(A.createLabelAction(fd({ name: 'x' }))).rejects.toBe(SENTINEL);
    expect(requireBoardWriter).toHaveBeenCalledWith('/tasks');
  });
});

describe('public user', () => {
  beforeEach(() => { vi.mocked(requireBoardWriter).mockResolvedValue(user as never); });

  it.each(cases)('%s calls its service and revalidates', async (_n, action, data, svc) => {
    await done(action(fd(data)));
    expect(requireBoardWriter).toHaveBeenCalledWith('/tasks?card=t1');
    expect(svc).toHaveBeenCalledTimes(1);
    expect(revalidatePath).toHaveBeenCalledWith('/tasks');
  });

  it.each([
    ['setDueDateAction', A.setDueDateAction, { taskId: 't1', date: '2026-12-24' }],
    ['updateLabelAction', A.updateLabelAction, { taskId: 'a&b', labelId: 'l1', name: 'x' }],
  ] as const)('%s redirects to the clean card URL on success (no error)', async (_n, action, data) => {
    await expect(action(fd(data))).rejects.toBe(REDIRECT);
    expect(REDIRECT.message).toBe(`/tasks?card=${encodeURIComponent(data.taskId)}`);
    expect(REDIRECT.message).not.toContain('error');
    expect(revalidatePath).toHaveBeenCalledWith('/tasks');
  });

  it('success redirects to the validated back URL with its filters', async () => {
    const back = '/tasks?view=list&place=barn&card=t1';
    await expect(A.toggleChecklistItemAction(fd({ taskId: 't1', itemId: 'i1', done: 'true', back }))).rejects.toBe(REDIRECT);
    expect(REDIRECT.message).toBe(back);
  });

  it.each(['https://evil.example/tasks', '//evil.example', '/tasks/files/x', '/tasksfoo', '/tasks?a=1\nb'])(
    'a hostile back %j falls back to the card URL', async (back) => {
      await expect(A.setDueDateAction(fd({ taskId: 't1', date: '2026-12-24', back }))).rejects.toBe(REDIRECT);
      expect(REDIRECT.message).toBe('/tasks?card=t1');
    });

  it('a typed error redirects to back with error replacing any old one', async () => {
    vi.mocked(comments.deleteTaskComment).mockRejectedValueOnce(new comments.TaskCommentForbiddenError());
    await expect(A.deleteCommentAction(fd({ taskId: 't1', commentId: 'c1', back: '/tasks?view=list&card=t1&error=old' }))).rejects.toBe(REDIRECT);
    expect(REDIRECT.message).toBe(`/tasks?view=list&card=t1&error=${encodeURIComponent(new comments.TaskCommentForbiddenError().message)}`);
  });

  it('moveTaskAction success revalidates but does not redirect', async () => {
    await A.moveTaskAction(fd({ taskId: 't1', status: 'doing', afterTaskId: '' }));
    expect(service.moveTask).toHaveBeenCalledTimes(1);
    expect(revalidatePath).toHaveBeenCalledWith('/tasks');
    expect(redirect).not.toHaveBeenCalled();
  });

  it('redirects to /tasks on success without a taskId', async () => {
    await expect(A.createLabelAction(fd({ name: 'x', color: '#ff0000' }))).rejects.toBe(REDIRECT);
    expect(REDIRECT.message).toBe('/tasks');
  });

  it('passes the session actor id', async () => {
    await done(A.addChecklistItemAction(fd({ taskId: 't1', text: 'x' })));
    expect(checklist.addChecklistItem).toHaveBeenCalledWith({ db: true }, { taskId: 't1', text: 'x', actorUserId: 'u1' });
    await done(A.addCommentAction(fd({ taskId: 't1', body: 'hi' })));
    expect(comments.addTaskComment).toHaveBeenCalledWith({ db: true }, { taskId: 't1', authorUserId: 'u1', body: 'hi' });
    await done(A.deleteCommentAction(fd({ taskId: 't1', commentId: 'c1' })));
    expect(comments.deleteTaskComment).toHaveBeenCalledWith({ db: true }, { commentId: 'c1', actor: { id: 'u1', roles: ['member'] } });
    await done(A.toggleLabelOnTaskAction(fd({ taskId: 't1', labelId: 'l1', on: 'false' })));
    expect(labels.removeLabelFromTask).toHaveBeenCalledWith({ db: true }, { taskId: 't1', labelId: 'l1', actorUserId: 'u1' });
    await done(A.setDueDateAction(fd({ taskId: 't1', date: '' })));
    expect(due.setDueDate).toHaveBeenCalledWith({ db: true }, { taskId: 't1', date: null, actorUserId: 'u1' });
    await done(A.setPlaceAction(fd({ taskId: 't1', mode: 'point', name: 'Dock', lon: '15.1', lat: '56.2' })));
    expect(place.setPlacePoint).toHaveBeenCalledWith({ db: true }, { taskId: 't1', name: 'Dock', lon: 15.1, lat: 56.2, actorUserId: 'u1' });
    await done(A.moveTaskAction(fd({ taskId: 't1', status: 'done', afterTaskId: '' })));
    expect(service.moveTask).toHaveBeenCalledWith({ db: true }, { taskId: 't1', status: 'done', afterTaskId: null, actorUserId: 'u1' });
  });

  it('uploads the file bytes with the declared type', async () => {
    await done(A.uploadAttachmentAction(fd({ taskId: 't1', file: file() })));
    const call = vi.mocked(attachments.addAttachment).mock.calls[0];
    expect(call[1]).toBe(storage);
    expect(call[2]).toMatchObject({ taskId: 't1', actorUserId: 'u1', file: { name: 'a.txt', declaredType: 'text/plain' } });
    expect([...call[2].file.bytes]).toEqual([1, 2, 3]);
  });

  it('ignores an invalid move status', async () => {
    await done(A.moveTaskAction(fd({ taskId: 't1', status: 'nope' })));
    expect(service.moveTask).not.toHaveBeenCalled();
  });

  it('rejects a non-numeric point without calling the service', async () => {
    await expect(A.setPlaceAction(fd({ taskId: 't1', mode: 'point', name: 'D', lon: '', lat: 'x' }))).rejects.toBe(REDIRECT);
    expect(place.setPlacePoint).not.toHaveBeenCalled();
  });

  it('turns a typed comment error into an error redirect', async () => {
    vi.mocked(comments.deleteTaskComment).mockRejectedValueOnce(new comments.TaskCommentForbiddenError());
    await expect(A.deleteCommentAction(fd({ taskId: 't1', commentId: 'c1' }))).rejects.toBe(REDIRECT);
    expect(REDIRECT.message).toMatch(/^\/tasks\?card=t1&error=/);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('turns a typed file error into an error redirect with an encoded taskId', async () => {
    vi.mocked(attachments.addAttachment).mockRejectedValueOnce(new attachments.FileTooLargeError());
    await expect(A.uploadAttachmentAction(fd({ taskId: 'a&b', file: file() }))).rejects.toBe(REDIRECT);
    expect(REDIRECT.message).toBe(`/tasks?card=a%26b&error=${encodeURIComponent('File is too large (max 25 MB)')}`);
  });

  it('passes the description to updateTaskText', async () => {
    await done(A.updateTaskTextAction(fd({ taskId: 't1', description: 'New' })));
    expect(service.updateTaskText).toHaveBeenCalledWith({ db: true }, { taskId: 't1', description: 'New', actorUserId: 'u1' });
  });

  it('turns a TaskTextError into an error redirect', async () => {
    vi.mocked(service.updateTaskText).mockRejectedValueOnce(new service.TaskTextError());
    await expect(A.updateTaskTextAction(fd({ taskId: 't1', description: ' ' }))).rejects.toBe(REDIRECT);
    expect(REDIRECT.message).toBe(`/tasks?card=t1&error=${encodeURIComponent('A task needs a description')}`);
  });

  it('rethrows unknown errors', async () => {
    const boom = new Error('boom');
    vi.mocked(comments.addTaskComment).mockRejectedValueOnce(boom);
    await expect(A.addCommentAction(fd({ taskId: 't1', body: 'x' }))).rejects.toBe(boom);
  });

  it('passes the details to updateTaskDetails', async () => {
    await done(A.updateTaskDetailsAction(fd({ taskId: 't1', details: 'line 1\nline 2' })));
    expect(service.updateTaskDetails).toHaveBeenCalledWith({ db: true }, { taskId: 't1', details: 'line 1\nline 2', actorUserId: 'u1' });
  });

  it.each(cases)('%s checks the task is a live standalone one after the gate (R17)', async (_n, action, data) => {
    await done(action(fd(data)));
    expect(assertLiveStandaloneTask).toHaveBeenCalledWith({ db: true }, 't1');
    expect(vi.mocked(requireBoardWriter).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(assertLiveStandaloneTask).mock.invocationCallOrder[0]);
  });

  it.each(cases)('%s with a deleted / sub-task / unknown taskId redirects with "Task not found" and writes nothing', async (_n, action, data) => {
    vi.mocked(assertLiveStandaloneTask).mockRejectedValueOnce(new service.TaskNotFoundError());
    await expect(action(fd({ ...data, back: '/tasks?view=list&card=t1' }))).rejects.toBe(REDIRECT);
    expect(REDIRECT.message).toBe(`/tasks?view=list&card=t1&error=${encodeURIComponent('Task not found')}`);
    for (const fn of allServiceFns()) expect(fn).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each([
    ['addChecklistItemAction', A.addChecklistItemAction, { text: 'x' }],
    ['addCommentAction', A.addCommentAction, { body: 'x' }],
    ['setDueDateAction', A.setDueDateAction, { date: '' }],
    ['updateTaskDetailsAction', A.updateTaskDetailsAction, { details: 'x' }],
    ['moveTaskAction', A.moveTaskAction, { status: 'doing' }],
  ] as const)('%s without a taskId fails as "Task not found"', async (_n, action, data) => {
    await expect(action(fd(data))).rejects.toBe(REDIRECT);
    expect(REDIRECT.message).toBe(`/tasks?error=${encodeURIComponent('Task not found')}`);
    for (const fn of allServiceFns()) expect(fn).not.toHaveBeenCalled();
  });

  it('label and item actions without a taskId still work (they need no task)', async () => {
    await expect(A.createLabelAction(fd({ name: 'x', color: '#ff0000' }))).rejects.toBe(REDIRECT);
    await expect(A.deleteCommentAction(fd({ commentId: 'c1' }))).rejects.toBe(REDIRECT);
    expect(labels.createLabel).toHaveBeenCalledTimes(1);
    expect(comments.deleteTaskComment).toHaveBeenCalledTimes(1);
    expect(assertLiveStandaloneTask).not.toHaveBeenCalled();
  });

  it.each([
    ['too large', new File([new Uint8Array(1)], 'big.bin'), MAX_FILE_BYTES + 1, 'File is too large (max 25 MB)'],
    ['empty', new File([], 'empty.txt'), 0, null],
  ] as const)('rejects a %s upload before reading its bytes', async (_n, f, size, msg) => {
    Object.defineProperty(f, 'size', { value: size });
    const arrayBuffer = vi.spyOn(f, 'arrayBuffer');
    await expect(A.uploadAttachmentAction(fd({ taskId: 't1', file: f }))).rejects.toBe(REDIRECT);
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(attachments.addAttachment).not.toHaveBeenCalled();
    expect(REDIRECT.message).toBe(`/tasks?card=t1&error=${encodeURIComponent(msg ?? new attachments.EmptyFileError().message)}`);
  });
});
