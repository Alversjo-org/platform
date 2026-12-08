'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { Input } from '@/components/ui/input';
import { directoryHref, parseDirectoryState, type DirectoryState } from '@/lib/roles/directory-url';
import { GRANTABLE_ROLES, ROLE_LABELS } from '@/lib/roles/labels';

export function RoleFinder({ state, children }: { state: DirectoryState; children: ReactNode }) {
  const router = useRouter();
  const [query, setQuery] = useState(state.q);
  const [pending, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    function restoreQuery() {
      clearTimeout(timer.current);
      setQuery(parseDirectoryState(new URLSearchParams(window.location.search)).q);
    }
    window.addEventListener('popstate', restoreQuery);
    return () => {
      clearTimeout(timer.current);
      window.removeEventListener('popstate', restoreQuery);
    };
  }, []);

  function search(value: string) {
    setQuery(value);
    clearTimeout(timer.current);
    const href = directoryHref({ mode: 'person', q: value, page: 1 });
    const navigate = () => startTransition(() => router.replace(href, { scroll: false }));
    if (value.trim()) timer.current = setTimeout(navigate, 250);
    else navigate();
  }

  const updating = pending || (state.mode === 'person' && query.trim() !== state.q);
  return (
    <section className="glass space-y-4 rounded-[28px] p-5 md:p-8">
      <nav aria-label="Find members" className="inline-flex max-w-full flex-wrap gap-1 rounded-3xl bg-ink/5 p-1">
        {(['person', 'role'] as const).map(mode => (
          <Link key={mode} prefetch={false} scroll={false} href={directoryHref({ mode, q: '', page: 1 })}
            aria-current={mode === state.mode ? 'page' : undefined}
            onNavigate={event => {
              if (mode === state.mode) { event.preventDefault(); return; }
              clearTimeout(timer.current);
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
        {updating ? <p className="text-sm text-ink-soft">Loading results…</p> : children}
      </div>
    </section>
  );
}
