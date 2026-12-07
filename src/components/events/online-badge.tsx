import { cn } from 'cn';

/** Small "Online" pill for events that have an online link. Never shows the link itself. */
export function OnlineBadge({ className }: { className?: string }) {
  return (
    <span className={cn('shrink-0 rounded-full bg-white/15 px-2 py-0.5 text-xs font-semibold text-white', className)}>
      Online
    </span>
  );
}
