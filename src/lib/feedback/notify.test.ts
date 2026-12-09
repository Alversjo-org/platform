import { describe, expect, it, vi } from 'vitest';
import { createDb, schema } from '@/db';
import type { NoticeMail } from '@/lib/email';
import { addFeedbackComment, createFeedback, type FeedbackContext } from './service';
import { mergeFeedback, setFeedbackStatus } from './board';
import { feedbackSubject, notifyFollowers } from './notify';

const context: FeedbackContext = {
  pagePath: '/events', pageTitle: 'Events', viewportW: 390, viewportH: 844, dpr: 3,
  userAgent: 'test-agent', appVersion: 'abc123',
};

async function setup() {
  const db = await createDb('pglite://memory');
  await db.insert(schema.user).values([
    { id: 'u1', email: 'u1@example.org', name: 'Reporter' },
    { id: 'u2', email: 'u2@example.org', name: 'Other' },
    { id: 'b', email: 'b@example.org', name: 'Board', isPublicMember: true },
  ]);
  const kept = await createFeedback(db, { reporterUserId: 'u1', kind: 'bug', body: 'Kept secret text\nmore', context });
  const dupe = await createFeedback(db, { reporterUserId: 'u2', kind: 'bug', body: 'My own words', context });
  await mergeFeedback(db, { feedbackId: dupe.id, intoId: kept.id, actorUserId: 'b' });
  // The board member follows too, so the actor rule is tested.
  await db.insert(schema.feedbackFollower).values({ feedbackId: kept.id, userId: 'b' });
  return { db, kept };
}

function collect() {
  const sent: NoticeMail[] = [];
  const send = vi.fn(async (m: NoticeMail) => { sent.push(m); });
  return { sent, send };
}

describe('feedback/notify subject', () => {
  it('is one plain-text line of at most 80 characters', () => {
    const s = feedbackSubject('<b>Hi</b>\nsecond line', 'reply');
    expect(s).not.toMatch(/\n/);
    expect(s.length).toBeLessThanOrEqual(80);
    expect(s).toContain('<b>Hi</b>');
    expect(s).not.toContain('second line');
    expect(feedbackSubject('y'.repeat(300), 'status').length).toBeLessThanOrEqual(80);
  });
});

describe('feedback/notify followers', () => {
  it('emails followers except the actor; merged followers see only their own text', async () => {
    const { db, kept } = await setup();
    await setFeedbackStatus(db, { feedbackId: kept.id, actorUserId: 'b', status: 'wont_do', reason: 'Not planned' });
    const { sent, send } = collect();
    const n = await notifyFollowers(db, { feedbackId: kept.id, actorUserId: 'b', event: 'status', send });
    expect(n).toBe(2);
    expect(sent.map((m) => m.to).sort()).toEqual(['u1@example.org', 'u2@example.org']);

    const toU2 = sent.find((m) => m.to === 'u2@example.org')!;
    expect(toU2.subject).toContain('My own words');
    expect(toU2.subject + toU2.text).not.toContain('Kept secret');
    expect(toU2.text).toContain("Your feedback on the app is now Won't do");
    expect(toU2.text).toContain('Not planned');
    expect(toU2.text).toContain('/feedback/mine');

    const toU1 = sent.find((m) => m.to === 'u1@example.org')!;
    expect(toU1.subject).toContain('Kept secret text');
  });

  it('sends the reply text and keeps going when one send fails', async () => {
    const { db, kept } = await setup();
    await addFeedbackComment(db, { feedbackId: kept.id, authorUserId: 'b', body: 'Thanks, looking into it', teamOnly: false, asBoard: true });
    const sent: NoticeMail[] = [];
    const send = vi.fn(async (m: NoticeMail) => {
      if (m.to === 'u1@example.org') throw new Error('boom');
      sent.push(m);
    });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const n = await notifyFollowers(db, { feedbackId: kept.id, actorUserId: 'b', event: 'reply', send });
    spy.mockRestore();
    expect(n).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain('Thanks, looking into it');
    expect(sent[0].text).toContain('/feedback/mine');
  });
});
