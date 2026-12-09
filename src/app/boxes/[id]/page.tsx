import { eq } from 'drizzle-orm';
import { notFound } from 'next/navigation';
import { getDb, schema } from '@/db';
import { AppShell } from '@/components/app-shell';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { canAccessBox, listShareCandidates } from '@/lib/boxes/access';
import { boxDeps } from '@/lib/boxes/deps';
import { liveState, stateBadgeVariant } from '@/lib/boxes/live';
import { boxOpenUrl } from '@/lib/boxes/urls';
import { assertPaidMember, hasAnyRole, requirePlatformContributor } from '@/lib/session';
import type { Box } from '@/db/schema';
import type { FlyMachineState } from '@/lib/fly';
import { destroyBoxAction, revokeBoxAction, shareBoxAction, startBoxAction, stopBoxAction } from '../actions';
import { MemberPicker } from './member-picker';

async function getLiveState(box: Box): Promise<FlyMachineState | 'unknown'> {
  try {
    const deps = await boxDeps();
    return await liveState(deps.fly, box);
  } catch {
    // No Fly client available (e.g. a dev box without FLY_API_TOKEN).
    return 'unknown';
  }
}

export const dynamic = 'force-dynamic';

export default async function BoxPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id } = await params;
  const { error } = await searchParams;
  const user = await requirePlatformContributor();
  await assertPaidMember(user);
  const db = await getDb();
  if (!(await canAccessBox(db, user, id))) notFound();
  const [box] = await db.select().from(schema.boxes).where(eq(schema.boxes.id, id));
  const members = await db
    .select({ userId: schema.user.id, email: schema.user.email })
    .from(schema.boxAccess)
    .innerJoin(schema.user, eq(schema.user.id, schema.boxAccess.userId))
    .where(eq(schema.boxAccess.boxId, id));
  const isAdmin = hasAnyRole(user, ['admin']);
  const candidates = isAdmin ? await listShareCandidates(db, id) : [];
  const state = await getLiveState(box);

  return (
    <AppShell user={user} className="md:px-20">
      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="mb-4 flex items-center justify-between">
        <h1 className="font-serif text-[36px] leading-tight font-bold md:text-[52px]">{box.name}</h1>
        <Button nativeButton={false} render={<a href={boxOpenUrl(box.id)} />}>Open</Button>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Machine</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p>Profile: <Badge variant="outline">{box.profile}</Badge></p>
            <p>Status: <Badge variant={stateBadgeVariant(state)}>{state}</Badge></p>
            <p>Host: <code>{box.id}.{process.env.BOXES_DOMAIN ?? 'boxes.localhost'}</code></p>
            <p className="text-muted-foreground">Fly machine {box.flyMachineId ?? '—'}, volume {box.flyVolumeId ?? '—'}</p>
            {isAdmin && (
              <div className="flex gap-2">
                {(state === 'stopped' || state === 'suspended' || state === 'created') && (
                  <form action={startBoxAction}><input type="hidden" name="id" value={box.id} /><Button type="submit" size="sm" variant="outline">Start</Button></form>
                )}
                {state === 'started' && (
                  <form action={stopBoxAction}><input type="hidden" name="id" value={box.id} /><Button type="submit" size="sm" variant="outline">Stop</Button></form>
                )}
                {state === 'starting' && <Button size="sm" variant="outline" disabled>Starting…</Button>}
                {state === 'stopping' && <Button size="sm" variant="outline" disabled>Stopping…</Button>}
                <form action={destroyBoxAction}><input type="hidden" name="id" value={box.id} /><Button type="submit" size="sm" variant="destructive">Destroy</Button></form>
              </div>
            )}
          </CardContent>
        </Card>
        <Card data-feedback-private>
          <CardHeader><CardTitle>Access</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <Table>
              <TableHeader><TableRow><TableHead>Email</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>
                {members.map((m) => (
                  <TableRow key={m.userId}>
                    <TableCell>{m.email}</TableCell>
                    <TableCell className="text-right">
                      {isAdmin && m.userId !== box.ownerUserId && (
                        <form action={revokeBoxAction}><input type="hidden" name="id" value={box.id} /><input type="hidden" name="userId" value={m.userId} /><Button type="submit" size="sm" variant="ghost">Revoke</Button></form>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {isAdmin && (
              <form action={shareBoxAction} className="flex items-end gap-2">
                <input type="hidden" name="id" value={box.id} />
                <div className="flex-1 space-y-2">
                  <Label htmlFor="email">Share with (must have logged in once)</Label>
                  {/* Keyed on the access list so a successful share clears the picked member. */}
                  <MemberPicker key={members.map((m) => m.userId).join()} id="email" name="email" candidates={candidates} />
                </div>
                <Button type="submit" size="sm">Share</Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
