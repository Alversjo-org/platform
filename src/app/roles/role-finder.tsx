'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTransition, type ReactNode } from 'react';
import { Input } from '@/components/ui/input';
import { directoryHref, type DirectoryState } from '@/lib/roles/directory-url';
import { GRANTABLE_ROLES, ROLE_LABELS } from '@/lib/roles/labels';
import { useMemberSearch } from './use-member-search';

export function RoleFinder({ state, children }: { state: DirectoryState; children: ReactNode }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const { query, search, updating } = useMemberSearch(state);
  return (
    <section className="glass space-y-4 rounded-[28px] p-5 md:p-8">
      <nav aria-label="Find members" className="inline-flex max-w-full flex-wrap gap-1 rounded-3xl bg-ink/5 p-1">
        {(['person', 'role'] as const).map(mode => (
          <Link key={mode} prefetch={false} scroll={false} href={directoryHref({ mode, q: '', page: 1 })}
            aria-current={mode === state.mode ? 'page' : undefined}
            onNavigate={event => {
              if (mode === state.mode) event.preventDefault();
            }}
            className="rounded-full px-3 py-2 text-sm font-semibold aria-[current=page]:bg-forest aria-[current=page]:text-snow">
            {mode === 'person' ? 'Find a person' : 'Browse by role'}
          </Link>
        ))}
      </nav>
      {state.mode === 'person' ? (
        <div>
          <label htmlFor="member-search" className="mb-1 block font-medium">Search members</label>
          <Input id="member-search" type="search" autoComplete="off" placeholder="Name, nickname or email"
            value={query} onChange={event => search(event.target.value)} />
        </div>
      ) : (
        <div>
          <label htmlFor="role-filter" className="mb-1 block font-medium">Role</label>
          <select id="role-filter" className="w-full rounded-xl border bg-field px-3 py-2" value={state.role ?? ''}
            onChange={event => {
              const role = GRANTABLE_ROLES.find(r => r === event.target.value);
              startTransition(() => router.push(directoryHref({ mode: 'role', q: '', role, page: 1 }), { scroll: false }));
            }}>
            <option value="">Choose a role…</option>
            {GRANTABLE_ROLES.map(role => <option key={role} value={role}>{ROLE_LABELS[role]}</option>)}
          </select>
        </div>
      )}
      <div aria-live="polite">
        {pending || updating ? <p className="text-sm text-ink-soft">Loading results…</p> : children}
      </div>
    </section>
  );
}
