import { BackField } from '@/components/tasks/card/back-field';
import { Button } from '@/components/ui/button';
import { addCommentAction, deleteCommentAction } from '@/app/tasks/card-actions';
import type { Role } from '@/db/schema';
import { visibleName } from '@/lib/members/privacy';
import type { CardComment } from '@/lib/tasks/card';

export const stockholmTime = (d: Date) => d.toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', dateStyle: 'medium', timeStyle: 'short' });

export function CardComments({ taskId, comments, viewer, backHref }: { backHref: string; taskId: string; comments: CardComment[]; viewer: { id: string; roles: Role[] } }) {
  return (
    <section aria-label="Comments" className="flex flex-col gap-2 text-sm">
      <h3 className="font-medium">Comments</h3>
      {comments.length === 0 && <p className="text-muted-foreground">No comments yet.</p>}
      <ul className="flex flex-col gap-3">
        {comments.map((c) => {
          // `Identifiable` wants an email, but `visibleName` never shows it; the comment shape carries none.
          const author = visibleName(viewer, {
            id: c.authorUserId, name: c.authorName ?? '', nickname: c.authorNickname, email: '', isPublicMember: c.authorIsPublic,
          });
          const canDelete = c.authorUserId === viewer.id || viewer.roles.includes('admin');
          return (
            <li key={c.id} className="rounded-md border p-2">
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span><span className="font-medium text-foreground">{author}</span> · {stockholmTime(c.createdAt)}</span>
                {canDelete && (
                  <form action={deleteCommentAction}>
                    <BackField href={backHref} />
                    <input type="hidden" name="taskId" value={taskId} />
                    <input type="hidden" name="commentId" value={c.id} />
                    <button type="submit" aria-label="Delete comment" className="hover:text-destructive">Delete</button>
                  </form>
                )}
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words">{c.body}</p>
            </li>
          );
        })}
      </ul>
      <form action={addCommentAction} className="flex flex-col gap-2">
        <BackField href={backHref} />
        <input type="hidden" name="taskId" value={taskId} />
        <textarea name="body" required rows={3} aria-label="New comment" placeholder="Write a comment" className="rounded-md border bg-background px-2 py-1" />
        <div><Button type="submit" size="sm" variant="outline">Comment</Button></div>
      </form>
    </section>
  );
}
