import type { Role } from '@/db/schema';
import { ROLE_HINTS, ROLE_LABELS } from '@/lib/roles/labels';

export function RoleSwitchRow({ role, held, locked, formId }: {
  role: Role; held: boolean; locked: boolean; formId: string;
}) {
  return (
    <div className="flex items-center gap-4">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{ROLE_LABELS[role]}</p>
        <p id={formId + '-hint'} className="text-sm text-ink-soft">{ROLE_HINTS[role]}</p>
      </div>
      <button type="submit" form={formId} role="switch" aria-checked={held} aria-label={ROLE_LABELS[role]}
        aria-describedby={formId + '-hint'} disabled={locked}
        className={`relative h-7 w-11 shrink-0 rounded-full border border-ink/10 transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${held ? 'bg-forest' : 'bg-ink/12'}`}>
        <span className={`absolute top-px left-px size-6 rounded-full bg-white shadow transition-transform ${held ? 'translate-x-4' : ''}`} />
      </button>
    </div>
  );
}
