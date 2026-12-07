import { describe, expect, it } from 'vitest';
import type { ActivityKind } from './activity';
import { describeActivity } from './activity-text';

const KINDS: ActivityKind[] = [
  'created', 'moved', 'assigned', 'unassigned', 'label_added', 'label_removed', 'due_set', 'due_cleared', 'place_set',
  'place_cleared', 'checklist_done', 'checklist_undone', 'comment_added', 'file_added', 'file_removed', 'deleted', 'restored',
];

describe('describeActivity', () => {
  it.each([
    ['created', null, 'created this task'],
    ['moved', { from: 'doing', to: 'done' }, 'moved this from Doing to Done'],
    ['assigned', { userId: 'u1' }, 'took this task'],
    ['unassigned', { userId: 'u1' }, 'let go of this task'],
    ['label_added', { labelId: 'l', name: 'Tools' }, 'added the label Tools'],
    ['label_removed', { labelId: 'l', name: 'Tools' }, 'removed the label Tools'],
    ['due_set', { date: '2026-12-24', from: null }, 'set the due date to 2026-12-24'],
    ['due_cleared', { from: '2026-12-24' }, 'cleared the due date'],
    ['place_set', { name: 'Barn', featureId: null }, 'set the place to Barn'],
    ['place_cleared', { from: 'Barn' }, 'cleared the place'],
    ['checklist_done', { itemId: 'i', text: 'Buy nails' }, 'ticked "Buy nails"'],
    ['checklist_undone', { itemId: 'i', text: 'Buy nails' }, 'unticked "Buy nails"'],
    ['comment_added', { commentId: 'c' }, 'added a comment'],
    ['file_added', { attachmentId: 'a', name: 'report.pdf' }, 'uploaded report.pdf'],
    ['file_removed', { attachmentId: 'a', name: 'report.pdf' }, 'removed report.pdf'],
    ['file_removed', { legacy: true }, 'removed the original image'],
    ['deleted', null, 'deleted this task'],
    ['restored', null, 'restored this task'],
  ] as const)('%s %j', (kind, detail, text) => {
    expect(describeActivity(kind, detail)).toBe(text);
  });

  it('never throws and never prints JSON for missing or odd detail', () => {
    for (const kind of KINDS) {
      for (const detail of [undefined, null, 'x', 5, [], {}, { name: 5, to: {}, from: [], date: {} }, { name: { a: 1 } }]) {
        const t = describeActivity(kind, detail);
        expect(t).toEqual(expect.any(String));
        expect(t.length).toBeGreaterThan(0);
        expect(t).not.toMatch(/[{}\[\]]|undefined|null|object/);
      }
    }
  });

  it('falls back for an unknown kind', () => {
    expect(describeActivity('mystery' as ActivityKind, {})).toBe('changed this task');
  });
});
