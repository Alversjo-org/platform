import { beforeEach, describe, expect, it, vi } from 'vitest';

const user = { id: 'session-user', email: 'u@example.org', roles: [] };

vi.mock('@/db', async (o) => ({ ...(await o<Record<string, unknown>>()), getDb: vi.fn(async () => ({})) }));
vi.mock('@/lib/session', () => ({ requireUser: vi.fn(async () => user) }));
vi.mock('@/lib/feedback/service', () => ({ listMyFeedback: vi.fn(async () => []) }));
vi.mock('@/components/app-shell', () => ({ AppShell: () => null }));
vi.mock('@/components/events/confirm-submit', () => ({ ConfirmSubmit: () => null }));

import type { ReactNode } from 'react';
import { listMyFeedback } from '@/lib/feedback/service';
import { requireUser } from '@/lib/session';
import { ConfirmSubmit } from '@/components/events/confirm-submit';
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

// Expands function components and collects the labels of every ConfirmSubmit in the tree.
function confirmLabels(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(confirmLabels);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const el = node as { type: unknown; props: { children?: ReactNode; label?: string } };
  if (el.type === ConfirmSubmit) return [el.props.label ?? ''];
  const own = typeof el.type === 'function' ? confirmLabels((el.type as (p: unknown) => unknown)(el.props)) : [];
  return [...own, ...confirmLabels(el.props.children)];
}

const item = (over: Record<string, unknown>) => ({
  id: 'f1', kind: 'bug', body: 'one\ntwo', status: 'new', wontDoReason: null, pagePath: '/events', createdAt: new Date(),
  merged: false, effectiveStatus: 'new', replies: [], hasPin: false, hasScreenshot: false, ...over,
});

describe('/feedback/mine withdraw button', () => {
  it('is offered for a plain new item and not for a merged one', async () => {
    vi.mocked(listMyFeedback).mockResolvedValueOnce([item({}), item({ id: 'f2', merged: true })] as never);
    const labels = confirmLabels(await render());
    expect(labels).toEqual(['Withdraw']);
  });
});
