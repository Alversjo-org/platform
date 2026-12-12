import { Panel } from '@/components/panel';
import { AppShell } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { requirePaidMember, requirePublicMember } from '@/lib/session';
import { createPurchaseProjectAction } from '../actions';

export const dynamic = 'force-dynamic';

export default async function NewWishlistItemPage() {
  const user = await requirePaidMember();
  await requirePublicMember(user, 'wishlist', '/wishlist/new');
  return (
    <AppShell user={user}>
      <h1 className="mb-4 font-serif text-[36px] leading-tight font-bold md:text-[52px]">Add wishlist item</h1>
      <Panel className="max-w-xl">
      <form action={createPurchaseProjectAction} className="space-y-4">
        <div className="space-y-2"><Label htmlFor="title">Title</Label><Input id="title" name="title" required /></div>
        <div className="space-y-2"><Label htmlFor="summary">Summary</Label><Textarea id="summary" name="summary" /></div>
        <div className="space-y-2"><Label htmlFor="body">Details</Label><Textarea id="body" name="body" rows={6} /></div>
        <Button type="submit">Add</Button>
      </form>
      </Panel>
    </AppShell>
  );
}
