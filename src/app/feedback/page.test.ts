import { beforeEach, describe, expect, it, vi } from 'vitest';

const NOT_FOUND = new Error('NEXT_NOT_FOUND_TEST');
const user = { id: 'u1', email: 'u@example.org', roles: ['platform-contributor'] };

vi.mock('@/db', async (o) => ({ ...(await o<Record<string, unknown>>()), getDb: vi.fn(async () => ({})) }));
vi.mock('@/lib/feedback/access', () => ({ requireFeedbackBoard: vi.fn(async () => user) }));
vi.mock('@/lib/feedback/board', () => ({
  getFeedbackBoard: vi.fn(async () => ({ cards: [], wontDo: [], labels: [] })),
}));
vi.mock('@/lib/feedback/service', () => ({ getFeedbackForBoard: vi.fn(async () => null) }));
vi.mock('@/lib/session', () => ({ isPublicMember: vi.fn(async () => true) }));
// The shell and client parts are not rendered here; keep their imports out of the test.
vi.mock('@/components/app-shell', () => ({ AppShell: () => null }));
vi.mock('@/components/feedback/board/feedback-kanban', () => ({ FeedbackKanban: () => null }));
vi.mock('@/components/feedback/board/merge-picker', () => ({ MergePicker: () => null }));

import { getDb } from '@/db';
import { requireFeedbackBoard } from '@/lib/feedback/access';
import { getFeedbackBoard } from '@/lib/feedback/board';
import { getFeedbackForBoard } from '@/lib/feedback/service';
import FeedbackBoardPage from './page';

const render = (sp: Record<string, string> = {}) => FeedbackBoardPage({ searchParams: Promise.resolve(sp) });

beforeEach(() => vi.clearAllMocks());

describe('/feedback page', () => {
  it('checks board access before touching the database', async () => {
    vi.mocked(requireFeedbackBoard).mockImplementationOnce(async () => { throw NOT_FOUND; });
    await expect(render({ card: 'f1' })).rejects.toBe(NOT_FOUND);
    expect(getDb).not.toHaveBeenCalled();
    expect(getFeedbackBoard).not.toHaveBeenCalled();
    expect(getFeedbackForBoard).not.toHaveBeenCalled();
  });

  it('passes the filters from the URL to the board query', async () => {
    await render({ kind: 'bug', label: 'l1', page: '/events', shot: '1', reporter: 'u9', view: 'list' });
    expect(getFeedbackBoard).toHaveBeenCalledWith(expect.anything(), {
      kind: 'bug', labelId: 'l1', pagePath: '/events', hasScreenshot: true, reporterId: 'u9',
    });
  });

  it('loads the card only when one is open', async () => {
    await render();
    expect(getFeedbackForBoard).not.toHaveBeenCalled();
    await render({ card: 'f1' });
    expect(getFeedbackForBoard).toHaveBeenCalledWith(expect.anything(), 'f1');
  });
});
