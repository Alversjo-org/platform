import { describe, expect, it } from 'vitest';
import { canSeeMember, HIDDEN_MEMBER_NAME, visibleName } from './privacy';

const priv = { id: 'p', name: 'Pat Private', nickname: null, email: 'p@example.org', isPublicMember: false };
const pub = { id: 'q', name: 'Quinn Public', nickname: 'Q', email: 'q@example.org', isPublicMember: true };

describe('canSeeMember / visibleName', () => {
  it('hides a private member from other members and from signed-out readers', () => {
    expect(canSeeMember({ id: 'x', roles: [] }, priv)).toBe(false);
    expect(canSeeMember({ id: 'x', roles: ['treasurer', 'wiki-editor', 'mapper'] }, priv)).toBe(false);
    expect(canSeeMember(null, priv)).toBe(false);
    expect(visibleName({ id: 'x', roles: [] }, priv)).toBe(HIDDEN_MEMBER_NAME);
  });
  it('shows a private member to themselves and to member-admin / admin', () => {
    expect(canSeeMember({ id: 'p', roles: [] }, priv)).toBe(true);
    expect(canSeeMember({ id: 'x', roles: ['member-admin'] }, priv)).toBe(true);
    expect(canSeeMember({ id: 'x', roles: ['admin'] }, priv)).toBe(true);
  });
  it('shows a public member to everyone, nickname first', () => {
    expect(visibleName({ id: 'x', roles: [] }, pub)).toBe('Q');
    expect(visibleName(null, pub)).toBe('Q');
  });
  it('never falls back to the email, even for a public member without a name', () => {
    const noName = { id: 'n', name: '', nickname: null, email: 'n@example.org', isPublicMember: true };
    expect(visibleName({ id: 'x', roles: [] }, noName)).toBe(HIDDEN_MEMBER_NAME);
  });
  it('treats an unknown subject as hidden', () => {
    expect(visibleName({ id: 'x', roles: ['admin'] }, undefined)).toBe(HIDDEN_MEMBER_NAME);
  });
});
