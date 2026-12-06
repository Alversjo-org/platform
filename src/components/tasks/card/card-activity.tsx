import type { TaskActivity } from '@/db/schema';
import { describeActivity } from '@/lib/tasks/activity-text';
import { stockholmTime } from './card-comments';

export function CardActivity({ activity, nameOf }: { activity: TaskActivity[]; nameOf: (userId: string | null) => string | null }) {
  return (
    <section aria-label="Activity" className="flex flex-col gap-2 text-sm">
      <h3 className="font-medium">Activity</h3>
      {activity.length === 0 && <p className="text-muted-foreground">Nothing yet.</p>}
      <ul className="flex flex-col gap-1">
        {activity.map((a) => (
          <li key={a.id} className="break-words text-muted-foreground">
            <span className="text-foreground">{(a.actorUserId && nameOf(a.actorUserId)) || 'Someone'}</span>{' '}
            {describeActivity(a.kind as Parameters<typeof describeActivity>[0], a.detail)} · {stockholmTime(a.createdAt)}
          </li>
        ))}
      </ul>
    </section>
  );
}
