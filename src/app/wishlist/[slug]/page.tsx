import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Panel } from '@/components/panel';
import { AppShell } from '@/components/app-shell';
import { getDb } from '@/db';
import { getProjectBySlug } from '@/lib/projects/service';
import { requirePaidMember } from '@/lib/session';

export const dynamic = 'force-dynamic';

export default async function WishlistItemPage({ params }: { params: Promise<{ slug: string }> }) {
  const user = await requirePaidMember();
  const { slug } = await params;
  const project = await getProjectBySlug(await getDb(), slug);
  if (!project || project.kind !== 'purchase') notFound();
  return (
    <AppShell user={user}>
      <Link href="/wishlist" className="text-sm text-muted-foreground hover:text-foreground">← Wishlist</Link>
      <h1 className="mt-2 font-serif text-[36px] leading-tight font-bold md:text-[52px]">{project.title}</h1>
      <Panel className="mt-4">
      {project.status === 'closed' && <p className="text-sm text-muted-foreground">Fulfilled</p>}
      {project.summary && <p className="mt-2">{project.summary}</p>}
      {project.body && <p className="mt-4 whitespace-pre-wrap">{project.body}</p>}
      {!project.summary && !project.body && project.status !== 'closed' && <p className="text-sm text-muted-foreground">No details yet.</p>}
      </Panel>
    </AppShell>
  );
}
