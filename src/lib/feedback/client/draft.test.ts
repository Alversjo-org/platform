import { describe, expect, it } from 'vitest';
import { emptyDraft, keepDraft, keptDraft, pointsElsewhere } from './draft';

describe('feedback draft', () => {
  it('starts empty and not parked', () => {
    expect(emptyDraft()).toEqual({ kind: null, body: '', shot: null, pin: null, parked: false });
  });

  it('keeps the draft between provider mounts (one per page)', () => {
    const shot = { url: 'blob:x', path: '/events' };
    keepDraft({ kind: 'bug', body: 'The date is wrong', shot, pin: null, parked: true });
    const back = keptDraft<typeof shot, never>();
    expect(back.body).toBe('The date is wrong');
    expect(back.shot).toBe(shot); // the same object: the blob URL stays valid
    expect(back.parked).toBe(true);
    keepDraft(emptyDraft());
    expect(keptDraft().body).toBe('');
  });

  it('treats only the More page as a place you point away from', () => {
    expect(pointsElsewhere('/more')).toBe(true);
    expect(pointsElsewhere('/events')).toBe(false);
    expect(pointsElsewhere('/more/x')).toBe(false);
    expect(pointsElsewhere('/')).toBe(false);
  });
});
