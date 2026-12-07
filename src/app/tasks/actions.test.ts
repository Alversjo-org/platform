import { beforeEach, describe, expect, it, vi } from 'vitest';

const SENTINEL = new Error('SENTINEL_CONSENT_REDIRECT');
const REDIRECT = new Error('NEXT_REDIRECT_TEST');
const getDb = vi.fn(async () => ({}));
const getImageStorage = vi.fn();
const user = { id: 'u1', email: 'u@example.org', roles: [] };

vi.mock('@/lib/session', () => ({
  requireBoardWriter: vi.fn(async () => { throw SENTINEL; }),
  requirePaidMember: vi.fn(async () => ({ id: 'u', email: 'u@example.org', roles: [] })),
  requirePublicMember: vi.fn(async () => undefined),
}));
vi.mock('@/db', () => ({ getDb: () => getDb() }));
vi.mock('@/lib/images/storage', () => ({ getImageStorage: () => getImageStorage() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: vi.fn((u: string) => { REDIRECT.message = u; throw REDIRECT; }) }));
vi.mock('@/lib/tasks/service', async (o) => {
  const actual = await o<Record<string, unknown>>();
  return {
    ...actual,
    createTask: vi.fn(), updateTaskStatus: vi.fn(), claimTask: vi.fn(), releaseTask: vi.fn(), deleteTask: vi.fn(), restoreTask: vi.fn(),
  };
});

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import * as service from '@/lib/tasks/service';
import { requireBoardWriter } from '@/lib/session';
import * as actions from './actions';
import {
  claimTaskAction, createTaskAction, deleteTaskAction, releaseTaskAction, restoreTaskAction, updateTaskStatusAction,
} from './actions';

const form = (extra: Record<string, string | File> = {}) => {
  const f = new FormData();
  f.set('description', 'Paint the dock');
  f.set('assignToMe', 'on');
  f.set('status', 'doing');
  f.set('taskId', 't1');
  for (const [k, v] of Object.entries(extra)) f.set(k, v);
  return f;
};

const cases = [
  ['createTaskAction', createTaskAction, service.createTask],
  ['updateTaskStatusAction', updateTaskStatusAction, service.updateTaskStatus],
  ['claimTaskAction', claimTaskAction, service.claimTask],
  ['releaseTaskAction', releaseTaskAction, service.releaseTask],
  ['deleteTaskAction', deleteTaskAction, service.deleteTask],
  ['restoreTaskAction', restoreTaskAction, service.restoreTask],
] as const;

/** The four card-panel actions whose consent `next` must bring the member back to the card. */
const panelCases = cases.filter(([n]) => ['updateTaskStatusAction', 'claimTaskAction', 'releaseTaskAction', 'restoreTaskAction'].includes(n));

const done = (p: Promise<void>) => p.catch((e) => { if (e !== REDIRECT) throw e; });

beforeEach(() => vi.clearAllMocks());

describe('task board actions: the consent gate comes first', () => {
  it.each(cases)('%s propagates the consent redirect and touches nothing', async (_name, action, svc) => {
    await expect(action(form())).rejects.toBe(SENTINEL);
    expect(requireBoardWriter).toHaveBeenCalledWith('/tasks');
    expect(svc).not.toHaveBeenCalled();
    expect(getDb).not.toHaveBeenCalled();
    expect(getImageStorage).not.toHaveBeenCalled();
  });

  it.each(panelCases)('%s from the card panel gates with next = the validated back URL', async (_name, action, svc) => {
    const back = '/tasks?view=list&place=Barn&card=t1';
    await expect(action(form({ back }))).rejects.toBe(SENTINEL);
    expect(requireBoardWriter).toHaveBeenCalledWith(back);
    expect(svc).not.toHaveBeenCalled();
    expect(getDb).not.toHaveBeenCalled();
  });

  it.each(panelCases)('%s with a hostile back gates with next = the card URL', async (_name, action, svc) => {
    await expect(action(form({ back: 'https://evil.example/tasks' }))).rejects.toBe(SENTINEL);
    expect(requireBoardWriter).toHaveBeenCalledWith('/tasks?card=t1');
    expect(svc).not.toHaveBeenCalled();
  });

  it('does not fall back to the paid-only gate', async () => {
    for (const [, action] of cases) await action(form()).catch(() => undefined);
    const session = await import('@/lib/session');
    expect(session.requirePaidMember).not.toHaveBeenCalled();
    expect(session.requirePublicMember).not.toHaveBeenCalled();
  });

  it('exports exactly the tested actions', () => {
    expect(Object.keys(actions).sort()).toEqual(cases.map(([n]) => n).sort());
  });
});

describe('task board actions: public user', () => {
  beforeEach(() => { vi.mocked(requireBoardWriter).mockResolvedValue(user as never); });

  it.each(cases)('%s turns TaskNotFoundError into an error redirect to the validated back', async (_name, action, svc) => {
    vi.mocked(svc).mockRejectedValueOnce(new service.TaskNotFoundError());
    await expect(action(form({ back: '/tasks?view=list&card=t1&error=old' }))).rejects.toBe(REDIRECT);
    expect(REDIRECT.message).toBe(`/tasks?view=list&card=t1&error=${encodeURIComponent('Task not found')}`);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each(cases)('%s without back turns a typed error into /tasks?error=', async (_name, action, svc) => {
    vi.mocked(svc).mockRejectedValueOnce(new service.TaskNotFoundError());
    await expect(action(form())).rejects.toBe(REDIRECT);
    expect(REDIRECT.message).toBe(`/tasks?error=${encodeURIComponent('Task not found')}`);
  });

  it.each(cases)('%s rethrows unknown errors', async (_name, action, svc) => {
    const boom = new Error('boom');
    vi.mocked(svc).mockRejectedValueOnce(boom);
    await expect(action(form())).rejects.toBe(boom);
  });

  it.each(cases)('%s without back revalidates and stays (no redirect)', async (_name, action, svc) => {
    await action(form());
    expect(svc).toHaveBeenCalledTimes(1);
    expect(revalidatePath).toHaveBeenCalledWith('/tasks');
    expect(redirect).not.toHaveBeenCalled();
  });

  it('deleteTaskAction returns to the validated back (the board without the card)', async () => {
    await expect(deleteTaskAction(form({ back: '/tasks?view=list&mine=1' }))).rejects.toBe(REDIRECT);
    expect(service.deleteTask).toHaveBeenCalledWith({}, { taskId: 't1', userId: 'u1' });
    expect(REDIRECT.message).toBe('/tasks?view=list&mine=1');
    expect(revalidatePath).toHaveBeenCalledWith('/tasks');
  });

  it('createTaskAction creates the task with self-service assignment and no image', async () => {
    const image = new File([new Uint8Array([1, 2, 3])], 'a.jpg', { type: 'image/jpeg' });
    await done(createTaskAction(form({ image })));
    expect(service.createTask).toHaveBeenCalledWith({}, { description: 'Paint the dock', createdByUserId: 'u1', assigneeUserId: 'u1' });
    expect(getImageStorage).not.toHaveBeenCalled();
  });

  it('createTaskAction rejects an over-long description with the TaskTextError message', async () => {
    vi.mocked(service.createTask).mockRejectedValueOnce(new service.TaskTextError('A description can be at most 500 characters'));
    await expect(createTaskAction(form({ description: 'x'.repeat(501), back: '/tasks?view=list' }))).rejects.toBe(REDIRECT);
    expect(REDIRECT.message).toBe(`/tasks?view=list&error=${encodeURIComponent('A description can be at most 500 characters')}`);
  });

  it('updateTaskStatusAction passes the actor and ignores an invalid status', async () => {
    await updateTaskStatusAction(form());
    expect(service.updateTaskStatus).toHaveBeenCalledWith({}, { taskId: 't1', status: 'doing', actorUserId: 'u1' });
    vi.clearAllMocks();
    vi.mocked(requireBoardWriter).mockResolvedValue(user as never);
    await updateTaskStatusAction(form({ status: 'nope' }));
    expect(service.updateTaskStatus).not.toHaveBeenCalled();
  });
});
