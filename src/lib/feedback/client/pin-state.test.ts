// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  HIDE_PINS_KEY, UNPLACED_KEY, getHidePins, getShowAllPins, pinsUrl, readUnplaced, recordPlacement, setHidePins,
  setShowAllPins, subscribePinPrefs, visiblePins,
} from './pin-state';

beforeEach(() => {
  localStorage.clear();
  setShowAllPins(false);
});

describe('pin preferences', () => {
  it('keeps "Hide my notes" in localStorage under feedback-hide-pins', () => {
    expect(HIDE_PINS_KEY).toBe('feedback-hide-pins');
    expect(getHidePins()).toBe(false);
    setHidePins(true);
    expect(localStorage.getItem('feedback-hide-pins')).toBe('1');
    expect(getHidePins()).toBe(true);
    setHidePins(false);
    expect(localStorage.getItem('feedback-hide-pins')).toBeNull();
  });

  it('keeps "Show feedback on this page" in memory only and tells subscribers about both', () => {
    let calls = 0;
    const stop = subscribePinPrefs(() => calls++);
    setShowAllPins(true);
    setHidePins(true);
    stop();
    setShowAllPins(false);
    expect(calls).toBe(2);
    expect(getShowAllPins()).toBe(false);
    expect(localStorage.length).toBe(1);
  });
});

describe('unplaced pins', () => {
  it('remembers ids that could not be placed under feedback-unplaced and forgets them once placed', () => {
    expect(UNPLACED_KEY).toBe('feedback-unplaced');
    recordPlacement({ placed: [], unplaced: ['a', 'b'] });
    recordPlacement({ placed: ['a'], unplaced: ['c', 'b'] });
    expect(readUnplaced()).toEqual(['b', 'c']);
    expect(JSON.parse(localStorage.getItem('feedback-unplaced')!)).toEqual(['b', 'c']);
  });

  it('survives junk in storage', () => {
    localStorage.setItem('feedback-unplaced', '{nope');
    expect(readUnplaced()).toEqual([]);
    localStorage.setItem('feedback-unplaced', JSON.stringify(['ok', 3, null]));
    expect(readUnplaced()).toEqual(['ok']);
  });

  it('keeps at most 200 ids, newest last', () => {
    recordPlacement({ placed: [], unplaced: Array.from({ length: 205 }, (_, i) => `id${i}`) });
    const ids = readUnplaced();
    expect(ids).toHaveLength(200);
    expect(ids[0]).toBe('id5');
  });
});

describe('pinsUrl', () => {
  it('asks for own pins, all of them, or the focused one', () => {
    const base = { isBoard: false, showAll: false, hide: false, focus: null };
    expect(pinsUrl('/events/x', base)).toBe('/feedback/pins?path=%2Fevents%2Fx');
    expect(pinsUrl('/events/x', { ...base, isBoard: true, showAll: true })).toBe('/feedback/pins?path=%2Fevents%2Fx&all=1');
    expect(pinsUrl('/events/x', { ...base, isBoard: true, focus: 'f1' })).toBe('/feedback/pins?path=%2Fevents%2Fx&focus=f1');
  });

  it('asks for nothing on staff pages, or when notes are hidden and nothing is asked for', () => {
    const base = { isBoard: true, showAll: true, hide: false, focus: 'f1' };
    expect(pinsUrl('/members', base)).toBeNull();
    expect(pinsUrl('/events/x', { isBoard: false, showAll: false, hide: true, focus: null })).toBeNull();
    // A member's "show all" means nothing.
    expect(pinsUrl('/events/x', { isBoard: false, showAll: true, hide: true, focus: null })).toBeNull();
    expect(pinsUrl('/events/x', { isBoard: false, showAll: false, hide: true, focus: 'f1' })).toBe('/feedback/pins?path=%2Fevents%2Fx');
  });
});

describe('visiblePins', () => {
  const pins = [{ id: 'a' }, { id: 'b' }];
  it('shows every fetched pin unless own notes are hidden, then only the focused one', () => {
    expect(visiblePins(pins, { isBoard: false, showAll: false, hide: false, focus: null })).toEqual(pins);
    expect(visiblePins(pins, { isBoard: false, showAll: false, hide: true, focus: 'b' })).toEqual([{ id: 'b' }]);
    expect(visiblePins(pins, { isBoard: true, showAll: true, hide: true, focus: null })).toEqual(pins);
  });
});
