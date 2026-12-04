import { describe, expect, it } from 'vitest';
import { consentUrl, isConsentReason, safeNext } from './consent';

describe('safeNext', () => {
  it('keeps same-site paths and sends everything else home', () => {
    expect(safeNext('/wiki/new')).toBe('/wiki/new');
    expect(safeNext('/tasks?deleted=10')).toBe('/tasks?deleted=10');
    expect(safeNext('https://evil.example')).toBe('/');
    expect(safeNext('//evil.example')).toBe('/');
    expect(safeNext('/\\evil.example')).toBe('/');
    expect(safeNext('javascript:alert(1)')).toBe('/');
    expect(safeNext('')).toBe('/');
    expect(safeNext(undefined)).toBe('/');
  });
});

describe('consentUrl / isConsentReason', () => {
  it('builds a consent link with the reason and a safe next', () => {
    expect(consentUrl('wiki', '/wiki/a-page/edit')).toBe('/consent?for=wiki&next=%2Fwiki%2Fa-page%2Fedit');
    expect(consentUrl('tasks', 'https://evil.example', { declined: true })).toBe('/consent?for=tasks&next=%2F&declined=1');
  });
  it('only knows the listed reasons', () => {
    expect(isConsentReason('events')).toBe(true);
    expect(isConsentReason('toString')).toBe(false);
    expect(isConsentReason(undefined)).toBe(false);
  });
});
