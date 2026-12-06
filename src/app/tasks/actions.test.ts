import { beforeEach, describe, expect, it, vi } from 'vitest';

const SENTINEL = new Error('SENTINEL_CONSENT_REDIRECT');
const getDb = vi.fn(async () => ({}));
const getImageStorage = vi.fn();

vi.mock('@/lib/session', () => ({
  requireBoardWriter: vi.fn(async () => { throw SENTINEL; }),
  requirePaidMember: vi.fn(async () => ({ id: 'u', email: 'u@example.org', roles: [] })),
  requirePublicMember: vi.fn(async () => undefined),
}));
vi.mock('@/db', () => ({ getDb: () => getDb() }));
vi.mock('@/lib/images/storage', () => ({ getImageStorage: () => getImageStorage() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/tasks/service', () => ({
  createTask: vi.fn(), updateTaskStatus: vi.fn(), claimTask: vi.fn(), releaseTask: vi.fn(), deleteTask: vi.fn(), restoreTask: vi.fn(),
}));

import * as service from '@/lib/tasks/service';
import { requireBoardWriter } from '@/lib/session';
import {
  claimTaskAction, createTaskAction, deleteTaskAction, releaseTaskAction, restoreTaskAction, updateTaskStatusAction,
} from './actions';

const form = () => {
  const f = new FormData();
  f.set('description', 'Paint the dock');
  f.set('assignToMe', 'on');
  f.set('status', 'doing');
  f.set('taskId', 't1');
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

describe('task board actions: the consent gate comes first', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(cases)('%s propagates the consent redirect and touches nothing', async (_name, action, svc) => {
    await expect(action(form())).rejects.toBe(SENTINEL);
    expect(requireBoardWriter).toHaveBeenCalledWith('/tasks');
    expect(svc).not.toHaveBeenCalled();
    expect(getDb).not.toHaveBeenCalled();
    expect(getImageStorage).not.toHaveBeenCalled();
  });

  it('does not fall back to the paid-only gate', async () => {
    for (const [, action] of cases) await action(form()).catch(() => undefined);
    const session = await import('@/lib/session');
    expect(session.requirePaidMember).not.toHaveBeenCalled();
    expect(session.requirePublicMember).not.toHaveBeenCalled();
  });
});
