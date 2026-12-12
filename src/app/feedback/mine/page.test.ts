import { beforeEach, describe, expect, it, vi } from 'vitest';

const user = { id: 'session-user', email: 'u@example.org', roles: [] };

vi.mock('@/db', async (o) => ({ ...(await o<Record<string, unknown>>()), getDb: vi.fn(async () => ({})) }));
vi.mock('@/lib/session', () => ({ requireUser: vi.fn(async () => user) }));
vi.mock('@/lib/feedback/service', () => ({ listMyFeedback: vi.fn(async () => []) }));
vi.mock('@/components/app-shell', () => ({ AppShell: () => null }));
vi.mock('@/components/events/confirm-submit', () => ({ ConfirmSubmit: () => null }));
vi.mock('@/components/feedback/unplaced-feedback', () => ({ UnplacedFeedback: () => null }));

import type { ReactNode } from 'react';
import { listMyFeedback } from '@/lib/feedback/service';
import { requireUser } from '@/lib/session';
import { ConfirmSubmit } from '@/components/events/confirm-submit';
import { UnplacedFeedback } from '@/components/feedback/unplaced-feedback';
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
  // A component that renders something already contains its children; one mocked to render
  // nothing (AppShell) is looked through.
  const rendered = typeof el.type === 'function' ? (el.type as (p: unknown) => unknown)(el.props) : undefined;
  if (rendered) return confirmLabels(rendered);
  return confirmLabels(el.props.children);
}

const item = (over: Record<string, unknown>) => ({
  id: 'f1', kind: 'bug', body: 'one\ntwo', status: 'new', wontDoReason: null, pagePath: '/events', createdAt: new Date(),
  merged: false, effectiveStatus: 'new', replies: [], hasPin: false, pinLabel: null, hasScreenshot: false, ...over,
});

describe('/feedback/mine withdraw button', () => {
  it('is offered for a plain new item and not for a merged one', async () => {
    vi.mocked(listMyFeedback).mockResolvedValueOnce([item({}), item({ id: 'f2', merged: true })] as never);
    const labels = confirmLabels(await render());
    expect(labels).toEqual(['Withdraw']);
  });
});

// Finds the props of the first element of `type` in the tree, expanding function components.
function findProps(node: unknown, type: unknown): Record<string, unknown> | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const found = findProps(n, type);
      if (found) return found;
    }
    return null;
  }
  if (!node || typeof node !== 'object' || !('props' in node)) return null;
  const el = node as { type: unknown; props: { children?: ReactNode } };
  if (el.type === type) return el.props as Record<string, unknown>;
  if (typeof el.type === 'function' && el.type !== UnplacedFeedback) {
    const found = findProps((el.type as (p: unknown) => unknown)(el.props), type);
    if (found) return found;
  }
  return findProps(el.props.children, type);
}

describe('/feedback/mine "Couldn\u2019t find its place"', () => {
  it('offers the open, unmerged items with a pin to the client list', async () => {
    vi.mocked(listMyFeedback).mockResolvedValueOnce([
      item({ id: 'open', hasPin: true, pinLabel: 'button "Sign up"', body: '\nFirst line\nmore' }),
      item({ id: 'nopin' }),
      item({ id: 'done', hasPin: true, status: 'done', effectiveStatus: 'done' }),
      item({ id: 'merged', hasPin: true, merged: true }),
    ] as never);
    const props = findProps(await render(), UnplacedFeedback);
    expect(props?.items).toEqual([{ id: 'open', title: 'First line', pagePath: '/events', pinLabel: 'button "Sign up"' }]);
  });
});
