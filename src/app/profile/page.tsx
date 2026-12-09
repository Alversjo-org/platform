import { asc, eq } from 'drizzle-orm';
import Link from 'next/link';
import { getDb, schema } from '@/db';
import { AppShell } from '@/components/app-shell';
import { AddPasskeyButton } from '@/components/passkeys/add-passkey-button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { ChangeEmailBox } from '@/components/members/change-email-box';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { requireUser } from '@/lib/session';
import { deletePasskeyAction, removeAvatarAction, updateProfileAction } from './actions';

export const dynamic = 'force-dynamic';

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sessionUser = await requireUser();
  const { error } = await searchParams;
  const db = await getDb();
  const [member] = await db.select().from(schema.user).where(eq(schema.user.id, sessionUser.id));
  const passkeys = await db
    .select({ id: schema.passkey.id, name: schema.passkey.name, createdAt: schema.passkey.createdAt })
    .from(schema.passkey)
    .where(eq(schema.passkey.userId, sessionUser.id))
    .orderBy(asc(schema.passkey.createdAt));

  return (
    <AppShell user={sessionUser} className="md:px-20">
      <h1 className="mb-6 font-serif text-[36px] leading-tight font-bold md:text-[52px]">Your profile</h1>
      {error && <Alert variant="destructive" className="mb-4"><AlertDescription>{error}</AlertDescription></Alert>}
      <Card className="max-w-md pt-6" data-feedback-private>
        <CardContent className="space-y-6">
          <div className="flex items-center gap-4">
            <Avatar image={member.image ?? null} name={member.name} email={member.email} className="size-16 text-lg" />
            {member.image && (
              <form action={removeAvatarAction}>
                <Button type="submit" variant="outline" size="sm">Remove photo</Button>
              </form>
            )}
          </div>
          <form action={updateProfileAction} className="space-y-4">
            <div className="space-y-2"><Label htmlFor="avatar">Photo</Label><Input id="avatar" name="avatar" type="file" accept="image/*" /></div>
            <div className="space-y-2"><Label htmlFor="name">Name</Label><Input id="name" name="name" defaultValue={member.name} /></div>
            <div className="space-y-2"><Label htmlFor="nickname">Nickname</Label><Input id="nickname" name="nickname" defaultValue={member.nickname ?? ''} /></div>
            <div className="space-y-2"><Label htmlFor="phoneNumber">Phone number</Label><Input id="phoneNumber" name="phoneNumber" type="tel" placeholder="+46701234567" defaultValue={member.phoneNumber ?? ''} /></div>
            <div className="space-y-2"><Label htmlFor="discordHandle">Discord handle</Label><Input id="discordHandle" name="discordHandle" defaultValue={member.discordHandle ?? ''} /></div>
            <label className="flex items-start gap-3 text-sm">
              <input type="checkbox" name="isPublicMember" defaultChecked={member.isPublicMember} className="mt-1" />
              <span>
                <span className="font-medium">I am a public member of the community</span>
                <span className="block text-muted-foreground">
                  Other members can see your name and photo and find you in the interface. Off by default: otherwise you show up as “A member”.
                </span>
              </span>
            </label>
            <Button type="submit">Save</Button>
          </form>
          <p className="text-sm"><Link href="/profile/bank" className="underline">Payout bank account</Link> <span className="text-muted-foreground">— where your outlays are paid back</span></p>
        </CardContent>
      </Card>
      <Card className="mt-6 max-w-md pt-6" data-feedback-private>
        <CardContent className="space-y-4">
          <div>
            <h2 className="font-medium">Email</h2>
            <p className="text-sm text-muted-foreground">Where your login codes go. We send a code to the new address to check it is yours.</p>
          </div>
          <ChangeEmailBox mode="self" currentEmail={member.email} />
        </CardContent>
      </Card>
      <Card className="mt-6 max-w-md pt-6" data-feedback-private>
        <CardContent className="space-y-4">
          <div>
            <h2 className="font-medium">Passkeys</h2>
            <p className="text-sm text-muted-foreground">
              Sign in with Face ID, your fingerprint or your screen lock instead of an emailed code. Works on iPhone,
              Android and computers; your phone or password manager keeps the key, we never see it. The email code keeps
              working either way.
            </p>
          </div>
          {passkeys.length > 0 && (
            <ul className="divide-y rounded-md border">
              {passkeys.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span>
                    {p.name ?? 'Passkey'}
                    {p.createdAt && <span className="block text-muted-foreground">Added {p.createdAt.toISOString().slice(0, 10)}</span>}
                  </span>
                  <form action={deletePasskeyAction}>
                    <input type="hidden" name="id" value={p.id} />
                    <Button type="submit" variant="ghost" size="sm">Remove</Button>
                  </form>
                </li>
              ))}
            </ul>
          )}
          <AddPasskeyButton first={passkeys.length === 0} />
        </CardContent>
      </Card>
    </AppShell>
  );
}
