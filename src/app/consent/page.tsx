import Link from 'next/link';
import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { AppShell } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { getDb, schema } from '@/db';
import { CONSENT_REASONS, consentUrl, isConsentReason, safeNext } from '@/lib/members/consent';
import { requireUser } from '@/lib/session';
import { acceptPublicMemberAction } from './actions';

export const dynamic = 'force-dynamic';

/** Asks a private member whether others may see their name before they act visibly. */
export default async function ConsentPage({ searchParams }: { searchParams: Promise<{ for?: string; next?: string; declined?: string }> }) {
  const user = await requireUser();
  const params = await searchParams;
  const next = safeNext(params.next);
  if (!isConsentReason(params.for)) redirect(next);
  const reason = CONSENT_REASONS[params.for];

  const db = await getDb();
  const [member] = await db
    .select({ name: schema.user.name, nickname: schema.user.nickname, isPublicMember: schema.user.isPublicMember })
    .from(schema.user).where(eq(schema.user.id, user.id));
  if (member?.isPublicMember) redirect(next); // already said yes; nothing to ask
  const shownName = member?.nickname?.trim() || member?.name.trim() || '';

  if (params.declined) {
    return (
      <AppShell user={user}>
        <Card className="mx-auto max-w-xl">
          <CardHeader>
            <CardTitle>You are staying private</CardTitle>
            <CardDescription>
              To {reason.doing}, your name has to be shown as {reason.source}. Since you chose No, you can’t {reason.doing} for now.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <p>Nothing has changed: other members still only see you as “A member”. You can change your mind at any time, here or on your profile.</p>
            <div className="flex flex-wrap gap-2">
              <Button nativeButton={false} render={<Link href="/" />}>Back to the start</Button>
              <Button nativeButton={false} variant="outline" render={<Link href={consentUrl(params.for, next)} />}>Let me reconsider</Button>
            </div>
          </CardContent>
        </Card>
      </AppShell>
    );
  }

  return (
    <AppShell user={user}>
      <Card className="mx-auto max-w-xl">
        <CardHeader>
          <CardTitle>You are about to act in a way that makes you visible</CardTitle>
          <CardDescription>
            To {reason.doing}, your name will be shown to other members as {reason.source}.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          {shownName ? (
            <>
              <p>
                Do you want others to be able to see the name you have set on this platform: <span className="font-semibold">{shownName}</span>?
                If you say yes you become a <span className="font-semibold">public member</span> of the community, which you can undo on your profile.
              </p>
              <div className="flex flex-wrap gap-2">
                <form action={acceptPublicMemberAction}>
                  <input type="hidden" name="for" value={params.for} />
                  <input type="hidden" name="next" value={next} />
                  <Button type="submit">Yes, show my name</Button>
                </form>
                <Button nativeButton={false} variant="outline" render={<Link href={consentUrl(params.for, next, { declined: true })} />}>No</Button>
              </div>
            </>
          ) : (
            <>
              <p>You haven’t set a name yet, so there is nothing to show. Set one on your profile first, then come back.</p>
              <Button nativeButton={false} render={<Link href="/profile" />}>Go to my profile</Button>
            </>
          )}
        </CardContent>
      </Card>
    </AppShell>
  );
}
