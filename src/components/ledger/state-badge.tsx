import type { VoucherMappingState } from '@/lib/ledger/amounts';
import { cn } from 'cn';

const TEXT: Record<VoucherMappingState, string> = { mapped: 'Mapped', partly: 'Partly mapped', unmapped: 'Unmapped', none: 'No P&L rows' };

export function StateBadge({ state, className }: { state: VoucherMappingState; className?: string }) {
  return (
    <span className={cn('inline-flex h-7 items-center rounded-full px-3 text-[13px] font-semibold',
      state === 'mapped' && 'bg-good/15 text-good-ink', state === 'partly' && 'bg-sun/30 text-ink', state === 'unmapped' && 'bg-[#b4231a]/10 text-[#6e1f17]', state === 'none' && 'bg-ink/8 text-ink-soft', className)}>
      {TEXT[state]}
    </span>
  );
}

export function ChangedBadge() {
  return <span className="inline-flex h-7 items-center rounded-full bg-sun/40 px-3 text-[13px] font-semibold">Changed in Fortnox</span>;
}
