import { describe, expect, it } from 'vitest';
import { describeFeedbackActivity } from './labels';
import { feedbackHref, mapPointHref, openPageHref, parseFeedbackQuery, toBoardFilters } from './board-url';

describe('parseFeedbackQuery', () => {
  it('reads view and filters, dropping unknown values', () => {
    expect(parseFeedbackQuery({ view: 'list', kind: 'idea', label: 'l1', page: '/map', shot: '1', reporter: 'u2' }))
      .toEqual({ view: 'list', kind: 'idea', label: 'l1', page: '/map', shot: true, reporter: 'u2' });
    expect(parseFeedbackQuery({ view: 'nope', kind: 'wish', shot: 'yes', label: ' ' })).toEqual({ view: 'kanban' });
    expect(parseFeedbackQuery({ kind: ['bug', 'idea'] })).toEqual({ view: 'kanban', kind: 'bug' });
  });

  it('maps to board filters', () => {
    expect(toBoardFilters(parseFeedbackQuery({ kind: 'bug', shot: '1' }))).toEqual({ kind: 'bug', hasScreenshot: true });
    expect(toBoardFilters({ view: 'kanban' })).toEqual({});
  });
});

describe('feedbackHref', () => {
  it('round-trips and adds the card', () => {
    const q = parseFeedbackQuery({ view: 'list', kind: 'bug', page: '/a b', shot: '1' });
    expect(feedbackHref(q)).toBe('/feedback?view=list&kind=bug&page=%2Fa+b&shot=1');
    expect(feedbackHref(q, 'f1')).toBe('/feedback?view=list&kind=bug&page=%2Fa+b&shot=1&card=f1');
    expect(feedbackHref({ view: 'kanban' })).toBe('/feedback');
    expect(parseFeedbackQuery(Object.fromEntries(new URLSearchParams(feedbackHref(q).split('?')[1])))).toEqual(q);
  });
});

describe('openPageHref', () => {
  it('links only to same-site paths', () => {
    expect(openPageHref('/events/x')).toBe('/events/x');
    expect(openPageHref('//evil.example')).toBeNull();
    expect(openPageHref('javascript:alert(1)')).toBeNull();
    expect(openPageHref('/\\evil.example')).toBeNull();
  });

  it('adds ?feedback=<id> to show the pin', () => {
    expect(openPageHref('/events/x', 'f 1')).toBe('/events/x?feedback=f+1');
    expect(openPageHref('//evil.example', 'f1')).toBeNull();
  });
});

describe('describeFeedbackActivity', () => {
  it('describes status changes with labels and the reason', () => {
    expect(describeFeedbackActivity('status_changed', { from: 'new', to: 'wont_do', reason: 'Out of scope' }))
      .toBe('moved it from New to Won’t do: Out of scope');
    expect(describeFeedbackActivity('label_added', { name: 'Map' })).toBe('added the label Map');
    expect(describeFeedbackActivity('commented', { teamOnly: true })).toBe('wrote a team-only note');
    expect(describeFeedbackActivity('something_new', null)).toBe('something_new');
  });
});

describe('mapPointHref', () => {
  it('opens the members\' map centred on the pin', () => {
    expect(mapPointHref(59.2123456, 14.1)).toBe('/map?lat=59.212346&lon=14.100000');
  });
});
