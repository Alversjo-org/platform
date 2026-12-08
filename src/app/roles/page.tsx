import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { getDb } from '@/db';
import { getRoleDirectoryMember, listRoleDirectory, type DirectoryPage } from '@/lib/roles/directory';
import { directoryHref, parseDirectoryState, type DirectoryState } from '@/lib/roles/directory-url';
import { ROLE_LABELS } from '@/lib/roles/labels';
import { listPendingRoleRequests, type PendingRoleRequest } from '@/lib/roles/request-service';
import { requireRoleAdmin } from '@/lib/session';
import { decideRoleRequestAction } from './actions';
import { RoleFinder } from './role-finder';

export const dynamic = 'force-dynamic';

function Results({ state, results }: { state: DirectoryState; results: DirectoryPage }) {
  return (
    <>
      {results.members.length ? (
        <ul className="divide-y border-y">
          {results.members.map(m => (
            <li key={m.id}>
              <Link prefetch={false} href={directoryHref({ ...state, member: m.id })}
                className="flex items-center justify-between gap-3 rounded-sm px-1 py-3 hover:bg-ink/5">
                <span className="min-w-0 wrap-anywhere"><strong>{m.name || m.nickname || m.email}</strong>
                  <span className="block text-sm text-ink-soft">{m.email}</span>
                </span>
                <span aria-hidden="true">→</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : <p>{state.page > 1 ? 'No members on this page.' : state.mode === 'role' ? 'No one holds this role.' : 'No matching members.'}</p>}
      {(state.page > 1 || results.hasNext) && (
        <nav aria-label="Results pages" className="mt-4 flex items-center gap-4 text-sm">
          {state.page > 1 && <Link prefetch={false} href={directoryHref({ ...state, page: state.page - 1 })}>← Previous</Link>}
          <span>Page {state.page}</span>
          {results.hasNext && <Link prefetch={false} href={directoryHref({ ...state, page: state.page + 1 })}>Next →</Link>}
        </nav>
      )}
    </>
  );
}

function PendingRequests({ requests }: { requests: PendingRoleRequest[] }) {
  if (!requests.length) return null;
  return (
    <section className="glass mt-4 rounded-[28px] p-5 md:p-8">
      <h2 className="mb-2 font-serif text-2xl font-bold">Pending requests</h2>
      <ul className="divide-y">
        {requests.map(req => (
          <li key={req.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0 wrap-anywhere">
              <strong>{req.userName || req.userEmail}</strong>
              <p className="text-sm text-ink-soft">{req.userEmail}</p>
              <p>Requested {ROLE_LABELS[req.role]} · {req.requestedAt.toLocaleDateString()}</p>
            </div>
            <form action={decideRoleRequestAction} className="flex gap-2">
              <input type="hidden" name="requestId" value={req.id} />
              <Button type="submit" name="approve" value="true" size="sm">Approve</Button>
              <Button type="submit" name="approve" value="false" size="sm" variant="outline">Deny</Button>
            </form>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default async function RolesPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await requireRoleAdmin();
  const raw = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string') params.set(key, value);
  }
  const state = parseDirectoryState(params);
  const db = await getDb();
  let content;
  if (state.member) {
    const member = await getRoleDirectoryMember(db, state.member);
    content = <>
      <Link prefetch={false} href={directoryHref({ ...state, member: undefined })} className="inline-block py-3">
        ← Back to {state.role ? ROLE_LABELS[state.role] : state.mode === 'role' ? 'roles' : 'search'}
      </Link>
      {member ? <h2>{member.email}</h2> : <p>Member could not be found.</p>}
    </>;
  } else {
    const filter = state.role ? { role: state.role } : state.q ? { q: state.q } : undefined;
    const [results, requests] = await Promise.all([
      filter ? listRoleDirectory(db, filter, state.page) : undefined,
      listPendingRoleRequests(db),
    ]);
    content = <>
      <RoleFinder key={state.mode} state={state}>{results && <Results state={state} results={results} />}</RoleFinder>
      <PendingRequests requests={requests} />
    </>;
  }
  return (
    <AppShell user={actor}>
      <div className="mx-auto w-full max-w-3xl">
        <h1 className="mb-4 font-serif text-[36px] leading-tight font-bold md:text-[52px]">Roles</h1>
        {params.get('error') && <Alert variant="destructive" className="mb-4"><AlertDescription>{params.get('error')}</AlertDescription></Alert>}
        {content}
      </div>
    </AppShell>
  );
}
