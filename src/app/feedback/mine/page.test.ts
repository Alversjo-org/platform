import { beforeEach, describe, expect, it, vi } from 'vitest';

const user = { id: 'session-user', email: 'u@example.org', roles: [] };

vi.mock('@/db', async (o) => ({ ...(await o<Record<string, unknown>>()), getDb: vi.fn(async () => ({})) }));
vi.mock('@/lib/session', () => ({ requireUser: vi.fn(async () => user) }));
vi.mock('@/lib/feedback/service', () => ({ listMyFeedback: vi.fn(async () => []) }));
vi.mock('@/components/app-shell', () => ({ AppShell: () => null }));
vi.mock('@/components/events/confirm-submit', () => ({ ConfirmSubmit: () => null }));

import { listMyFeedback } from '@/lib/feedback/service';
import { requireUser } from '@/lib/session';
import MyFeedbackPage from './page';

const render = (sp: Record<string, string> = {}) => MyFeedbackPage({ searchParams: Promise.resolve(sp) });

beforeEach(() => vi.clearAllMocks());

describe('/feedback/mine page', () => {
  it('lists only the session user, ignoring ids in the URL', async () => {
    await render({ userId: 'someone-else', reporter: 'u9', id: 'f1' });
    expect(requireUser).toHaveBeenCalledTimes(1);
    expect(listMyFeedback).toHaveBeenCalledTimes(1);
    expect(listMyFeedback).toHaveBeenCalledWith(expect.anything(), 'session-user');
  });
});
