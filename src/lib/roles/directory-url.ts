import type { Role } from '@/db/schema';
import { GRANTABLE_ROLES } from './labels';
import { DIRECTORY_PAGE_SIZE } from './directory-size';

export type DirectoryState = { mode: 'person' | 'role'; q: string; role?: Role; page: number; member?: string };

export function parseDirectoryState(params: URLSearchParams): DirectoryState {
  const mode = params.get('mode') === 'role' ? 'role' : 'person';
  const role = GRANTABLE_ROLES.find(r => r === params.get('role'));
  const rawPage = params.get('page') ?? '';
  const page = /^\d+$/.test(rawPage) ? Number(rawPage) : 1;
  return {
    mode,
    q: mode === 'person' ? (params.get('q') ?? '').trim() : '',
    role: mode === 'role' ? role : undefined,
    page: page >= 1 && Number.isSafeInteger(page * DIRECTORY_PAGE_SIZE) ? page : 1,
    member: params.get('member') || undefined,
  };
}

export function directoryHref(state: DirectoryState): string {
  const params = new URLSearchParams();
  if (state.mode === 'role') {
    params.set('mode', 'role');
    if (state.role) params.set('role', state.role);
  } else if (state.q.trim()) {
    params.set('q', state.q.trim());
  }
  if (state.page > 1) params.set('page', String(state.page));
  if (state.member) params.set('member', state.member);
  return params.size ? '/roles?' + params : '/roles';
}
