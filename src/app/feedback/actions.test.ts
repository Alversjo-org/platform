import { beforeEach, describe, expect, it, vi } from 'vitest';

const NOT_FOUND = new Error('NEXT_NOT_FOUND_TEST');
const REDIRECT = new Error('NEXT_REDIRECT_TEST');
const user = { id: 'u1', email: 'u@example.org', roles: [] };
const storage = { delete: vi.fn(async () => undefined) };
// Enough of a drizzle chain for the "status before" read.
const fakeDb = { select: () => ({ from: () => ({ where: async () => [{ status: 'new' }] }) }) };

vi.mock('@/db', async (o) => ({ ...(await o<Record<string, unknown>>()), getDb: vi.fn(async () => fakeDb) }));
vi.mock('@/lib/images/storage', () => ({ getImageStorage: () => storage }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((u: string) => { REDIRECT.message = u; throw REDIRECT; }),
  notFound: vi.fn(() => { throw NOT_FOUND; }),
}));
vi.mock('@/lib/session', () => ({
  requireUser: vi.fn(async () => user),
  requirePublicMember: vi.fn(async () => undefined),
}));
vi.mock('@/lib/feedback/access', async (o) => ({ ...(await o<Record<string, unknown>>()), requireFeedbackBoard: vi.fn(async () => user) }));
vi.mock('@/lib/feedback/screenshots', () => ({ storeFeedbackScreenshot: vi.fn(async () => 'feedback/k1.webp') }));
vi.mock('@/lib/feedback/notify', () => ({ notifyFollowers: vi.fn(async () => 0) }));
vi.mock('@/lib/feedback/service', async (o) => ({
  ...(await o<Record<string, unknown>>()),
  createFeedback: vi.fn(async (_db: unknown, i: { screenshotKey?: string | null }) => ({ id: 'f9', screenshotKey: i.screenshotKey ?? null })),
  addFeedbackComment: vi.fn(async () => ({})),
  withdrawFeedback: vi.fn(async () => ({ screenshotKey: 'feedback/old.webp' })),
}));
vi.mock('@/lib/feedback/board', () => ({
  setFeedbackStatus: vi.fn(), moveFeedback: vi.fn(), mergeFeedback: vi.fn(), addFeedbackLabel: vi.fn(),
  removeFeedbackLabel: vi.fn(), createFeedbackLabel: vi.fn(async () => ({ id: 'l-new' })), addFeedbackLink: vi.fn(),
  clearNeedsReply: vi.fn(),
}));

import * as board from '@/lib/feedback/board';
import { requireFeedbackBoard } from '@/lib/feedback/access';
import { notifyFollowers } from '@/lib/feedback/notify';
import { storeFeedbackScreenshot } from '@/lib/feedback/screenshots';
import * as service from '@/lib/feedback/service';
import { FeedbackInputError } from '@/lib/feedback/errors';
import { requirePublicMember } from '@/lib/session';
import * as actions from './actions';

const context = { pagePath: '/events', pageTitle: 'Events', viewportW: 390, viewportH: 844, dpr: 3, userAgent: 'ua', appVersion: 'v1' };
const form = (extra: Record<string, string | File> = {}) => {
  const f = new FormData();
  f.set('feedbackId', 'f1');
  f.set('status', 'planned');
  f.set('body', 'Hello');
  f.set('intoId', 'f2');
  f.set('labelId', 'l1');
  f.set('url', 'https://example.org/pr/1');
  for (const [k, v] of Object.entries(extra)) f.set(k, v);
  return f;
};
const submitForm = (extra: Record<string, string | File> = {}) =>
  form({ kind: 'bug', body: 'It broke', context: JSON.stringify(context), ...extra });
const png = () => new File([new Uint8Array([1, 2, 3])], 's.png', { type: 'image/png' });
const redirected = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { if (e === REDIRECT) return REDIRECT.message; throw e; }
  throw new Error('no redirect');
};

const boardCases = [
  ['moveFeedbackAction', actions.moveFeedbackAction, board.moveFeedback],
  ['setFeedbackStatusAction', actions.setFeedbackStatusAction, board.setFeedbackStatus],
  ['replyToFeedbackAction', actions.replyToFeedbackAction, service.addFeedbackComment],
  ['mergeFeedbackAction', actions.mergeFeedbackAction, board.mergeFeedback],
  ['addFeedbackLabelAction', actions.addFeedbackLabelAction, board.addFeedbackLabel],
  ['removeFeedbackLabelAction', actions.removeFeedbackLabelAction, board.removeFeedbackLabel],
  ['addFeedbackLinkAction', actions.addFeedbackLinkAction, board.addFeedbackLink],
  ['clearNeedsReplyAction', actions.clearNeedsReplyAction, board.clearNeedsReply],
] as const;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireFeedbackBoard).mockResolvedValue(user as never);
});

describe('board actions: access', () => {
  it.each(boardCases)('%s gives a non-board user notFound and touches nothing', async (_n, action, svc) => {
    vi.mocked(requireFeedbackBoard).mockImplementationOnce(async () => { throw NOT_FOUND; });
    await expect(action(form())).rejects.toBe(NOT_FOUND);
    expect(requirePublicMember).not.toHaveBeenCalled();
    expect(svc).not.toHaveBeenCalled();
  });

  it.each(boardCases)('%s sends a private board member to consent with next = the card', async (_n, action, svc) => {
    vi.mocked(requirePublicMember).mockImplementationOnce(async () => { throw REDIRECT; REDIRECT.message = 'consent'; });
    await expect(action(form())).rejects.toBe(REDIRECT);
    expect(requirePublicMember).toHaveBeenCalledWith(user, 'feedback', '/feedback?card=f1');
    expect(svc).not.toHaveBeenCalled();
  });

  it.each(boardCases.filter(([n]) => n !== 'moveFeedbackAction'))('%s redirects to the card after success', async (_n, action) => {
    const to = await redirected(action(form()));
    expect(to).toBe(_n === 'mergeFeedbackAction' ? '/feedback?card=f2' : '/feedback?card=f1');
  });

  it('a drag (move) stays on the board after success, but still reports a typed error on the card', async () => {
    await expect(actions.moveFeedbackAction(form())).resolves.toBeUndefined();
    vi.mocked(board.moveFeedback).mockRejectedValueOnce(new FeedbackInputError('Nope'));
    expect(await redirected(actions.moveFeedbackAction(form()))).toBe('/feedback?card=f1&error=Nope');
  });

  it('a typed service error goes back as ?card=&error=', async () => {
    vi.mocked(board.setFeedbackStatus).mockRejectedValueOnce(new FeedbackInputError('Give a reason'));
    const to = await redirected(actions.setFeedbackStatusAction(form({ status: 'wont_do' })));
    expect(to).toBe('/feedback?card=f1&error=Give%20a%20reason');
  });
});

describe('board notifications', () => {
  it('a status change notifies followers', async () => {
    await redirected(actions.setFeedbackStatusAction(form({ status: 'done' })));
    expect(notifyFollowers).toHaveBeenCalledWith(fakeDb, { feedbackId: 'f1', actorUserId: 'u1', event: 'status' });
  });

  it('a public reply notifies, a team-only reply does not', async () => {
    await redirected(actions.replyToFeedbackAction(form()));
    expect(notifyFollowers).toHaveBeenCalledWith(fakeDb, { feedbackId: 'f1', actorUserId: 'u1', event: 'reply' });
    vi.mocked(notifyFollowers).mockClear();
    await redirected(actions.replyToFeedbackAction(form({ teamOnly: 'on' })));
    expect(service.addFeedbackComment).toHaveBeenLastCalledWith(fakeDb, expect.objectContaining({ teamOnly: true, asBoard: true }));
    expect(notifyFollowers).not.toHaveBeenCalled();
  });

  it('a label can be created and assigned in one go', async () => {
    await redirected(actions.addFeedbackLabelAction(form({ labelId: '', name: 'Map', color: '#112233' })));
    expect(board.createFeedbackLabel).toHaveBeenCalledWith(fakeDb, { name: 'Map', color: '#112233' });
    expect(board.addFeedbackLabel).toHaveBeenCalledWith(fakeDb, { feedbackId: 'f1', labelId: 'l-new', actorUserId: 'u1' });
  });
});

describe('submitFeedbackAction', () => {
  it('stores the report', async () => {
    expect(await actions.submitFeedbackAction(submitForm())).toEqual({ ok: true, id: 'f9' });
    expect(service.createFeedback).toHaveBeenCalledWith(fakeDb, expect.objectContaining({
      reporterUserId: 'u1', kind: 'bug', body: 'It broke', context, anchor: null, map: null, screenshotKey: null,
    }));
  });

  it('deletes the stored screenshot when createFeedback throws', async () => {
    vi.mocked(service.createFeedback).mockRejectedValueOnce(new FeedbackInputError('Write something'));
    const r = await actions.submitFeedbackAction(submitForm({ screenshot: png() }));
    expect(r).toEqual({ ok: false, error: 'Write something' });
    expect(storeFeedbackScreenshot).toHaveBeenCalled();
    expect(storage.delete).toHaveBeenCalledWith('feedback/k1.webp');
  });

  it('does not store a screenshot on a staff page', async () => {
    const staff = { ...context, pagePath: '/members' };
    expect(await actions.submitFeedbackAction(submitForm({ screenshot: png(), context: JSON.stringify(staff) }))).toEqual({ ok: true, id: 'f9' });
    expect(storeFeedbackScreenshot).not.toHaveBeenCalled();
    expect(service.createFeedback).toHaveBeenCalledWith(fakeDb, expect.objectContaining({ screenshotKey: null }));
  });

  it('deletes the stored screenshot when the saved row does not keep it', async () => {
    vi.mocked(service.createFeedback).mockResolvedValueOnce({ id: 'f9', screenshotKey: null } as never);
    expect(await actions.submitFeedbackAction(submitForm({ screenshot: png() }))).toEqual({ ok: true, id: 'f9' });
    expect(storage.delete).toHaveBeenCalledWith('feedback/k1.webp');
  });

  it('keeps the screenshot when the row has it', async () => {
    await actions.submitFeedbackAction(submitForm({ screenshot: png() }));
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it('rejects malformed or wrongly shaped JSON and stores nothing', async () => {
    const error = 'Something went wrong sending your feedback. Please try again.';
    const bad: Array<Record<string, string>> = [{ context: '{nope' }, { anchor: '{"x":1}' }, { map: '{"lon":"a","lat":1,"featureId":null}' }];
    for (const extra of bad) {
      expect(await actions.submitFeedbackAction(submitForm({ screenshot: png(), ...extra }))).toEqual({ ok: false, error });
    }
    expect(storeFeedbackScreenshot).not.toHaveBeenCalled();
    expect(service.createFeedback).not.toHaveBeenCalled();
  });

  const goodAnchor = {
    anchorKey: 'event-x', selector: '#signup', xpath: '/html/body/button', quote: { exact: 'Sign up', prefix: 'a', suffix: 'b' },
    fingerprint: { tag: 'button', role: null, ariaLabel: null, index: 0 }, offset: { x: 0.5, y: 1 }, label: 'button "Sign up"',
  };
  const goodMap = { lon: 14.5, lat: 59.1, featureId: 'f1' };
  const SEND_FAILED = 'Something went wrong sending your feedback. Please try again.';

  it('accepts an anchor and map point within bounds', async () => {
    const r = await actions.submitFeedbackAction(submitForm({ anchor: JSON.stringify(goodAnchor), map: JSON.stringify(goodMap) }));
    expect(r).toEqual({ ok: true, id: 'f9' });
    expect(service.createFeedback).toHaveBeenCalledWith(fakeDb, expect.objectContaining({ anchor: goodAnchor, map: goodMap }));
  });

  it('rejects oversize or out-of-range anchor, map and context fields and stores nothing', async () => {
    const long = (n: number) => 'x'.repeat(n);
    const a = (over: object) => ({ anchor: JSON.stringify({ ...goodAnchor, ...over }) });
    const fp = (over: object) => a({ fingerprint: { ...goodAnchor.fingerprint, ...over } });
    const q = (over: object) => a({ quote: { ...goodAnchor.quote, ...over } });
    const m = (over: object) => ({ map: JSON.stringify({ ...goodMap, ...over }) });
    const c = (over: object) => ({ context: JSON.stringify({ ...context, ...over }) });
    const bad: Array<Record<string, string>> = [
      a({ selector: long(2001) }), a({ xpath: long(2001) }), a({ label: long(121) }), a({ anchorKey: long(201) }),
      q({ exact: long(201) }), q({ prefix: long(65) }), q({ suffix: long(65) }),
      fp({ tag: long(201) }), fp({ role: long(201) }), fp({ ariaLabel: long(201) }), fp({ index: -1 }), fp({ index: 1.5 }),
      a({ offset: { x: 1.1, y: 0.5 } }), a({ offset: { x: 0.5, y: -0.1 } }),
      m({ lon: 181 }), m({ lat: -91 }), m({ featureId: long(201) }),
      c({ pageTitle: long(301) }), c({ userAgent: long(501) }), c({ appVersion: long(65) }),
      c({ viewportW: 0 }), c({ viewportH: 10001 }), c({ dpr: 0.4 }), c({ dpr: 9 }), c({ pagePath: '/' + long(500) }),
    ];
    for (const extra of bad) {
      expect(await actions.submitFeedbackAction(submitForm({ screenshot: png(), ...extra })), JSON.stringify(extra).slice(0, 80))
        .toEqual({ ok: false, error: SEND_FAILED });
    }
    expect(storeFeedbackScreenshot).not.toHaveBeenCalled();
    expect(service.createFeedback).not.toHaveBeenCalled();
  });

  it('rejects a page path that is relative or not same-site, so the staff-page rule cannot be sidestepped', async () => {
    for (const pagePath of ['members/x', '//members', '/\\members', 'https://evil.example/members', '']) {
      const r = await actions.submitFeedbackAction(submitForm({ screenshot: png(), context: JSON.stringify({ ...context, pagePath }) }));
      expect(r, pagePath).toEqual({ ok: false, error: SEND_FAILED });
    }
    expect(storeFeedbackScreenshot).not.toHaveBeenCalled();
    expect(service.createFeedback).not.toHaveBeenCalled();
  });

  it('treats an encoded staff path as a staff page: no screenshot stored', async () => {
    const r = await actions.submitFeedbackAction(submitForm({ screenshot: png(), context: JSON.stringify({ ...context, pagePath: '/%6Dembers' }) }));
    expect(r).toEqual({ ok: true, id: 'f9' });
    expect(storeFeedbackScreenshot).not.toHaveBeenCalled();
  });

  it('returns a screenshot validation message', async () => {
    vi.mocked(storeFeedbackScreenshot).mockRejectedValueOnce(new FeedbackInputError('The screenshot is too large (max 2 MB)'));
    expect(await actions.submitFeedbackAction(submitForm({ screenshot: png() })))
      .toEqual({ ok: false, error: 'The screenshot is too large (max 2 MB)' });
    expect(service.createFeedback).not.toHaveBeenCalled();
  });
});

describe('reporter actions', () => {
  it('a comment is the reporter’s own, goes back to My feedback and sends no email', async () => {
    expect(await redirected(actions.commentOnMyFeedbackAction(form()))).toBe('/feedback/mine');
    expect(service.addFeedbackComment).toHaveBeenCalledWith(fakeDb, {
      feedbackId: 'f1', authorUserId: 'u1', body: 'Hello', teamOnly: false, asBoard: false,
    });
    expect(notifyFollowers).not.toHaveBeenCalled();
  });

  it('withdrawing deletes the screenshot', async () => {
    expect(await redirected(actions.withdrawFeedbackAction(form()))).toBe('/feedback/mine');
    expect(service.withdrawFeedback).toHaveBeenCalledWith(fakeDb, { feedbackId: 'f1', userId: 'u1' });
    expect(storage.delete).toHaveBeenCalledWith('feedback/old.webp');
  });
});
