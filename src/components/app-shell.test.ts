import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/db', async (o) => ({ ...(await o<Record<string, unknown>>()), getDb: vi.fn(async () => ({})) }));
vi.mock('@/lib/feedback/board', () => ({ countFeedbackAttention: vi.fn(async () => 3) }));
// Client components are not rendered here.
vi.mock('@/components/feedback/feedback-dialog', () => ({ FeedbackDialogProvider: () => null }));
vi.mock('@/components/feedback/feedback-trigger', () => ({ FeedbackTrigger: () => null }));
vi.mock('@/components/nav-links', () => ({ DesktopNavLinks: () => null, TabBar: () => null }));

import type { Role } from '@/db/schema';
import { countFeedbackAttention } from '@/lib/feedback/board';
import { desktopNavItems, feedbackAttentionFor } from './app-shell';

const as = (...roles: Role[]) => ({ id: 'u1', email: 'u@example.org', roles });

beforeEach(() => vi.clearAllMocks());

describe('desktopNavItems: Feedback', () => {
  it('shows Feedback right after Boxes, with its count, to paid platform contributors', () => {
    for (const role of ['admin', 'platform-contributor'] as const) {
      const items = desktopNavItems(as(role), true, 4);
      const boxes = items.findIndex((i) => i.href === '/boxes');
      expect(items[boxes + 1]).toEqual({ href: '/feedback', label: 'Feedback board', count: 4 });
    }
  });

  it('hides Feedback from unpaid contributors and from paid members without the role', () => {
    expect(desktopNavItems(as('platform-contributor'), false, 4).some((i) => i.href === '/feedback')).toBe(false);
    expect(desktopNavItems(as(), true, 4).some((i) => i.href === '/feedback')).toBe(false);
    expect(desktopNavItems(as('treasurer'), true).some((i) => i.href === '/feedback')).toBe(false);
  });
});

describe('feedbackAttentionFor', () => {
  it('counts for board users', async () => {
    expect(await feedbackAttentionFor(as('platform-contributor'), true)).toBe(3);
  });

  it('does not query for anyone else', async () => {
    expect(await feedbackAttentionFor(as('platform-contributor'), false)).toBe(0);
    expect(await feedbackAttentionFor(as(), true)).toBe(0);
    expect(countFeedbackAttention).not.toHaveBeenCalled();
  });
});
