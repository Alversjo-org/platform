import { FinanceTabs } from '@/components/finance-tabs';
import { Alert, AlertDescription } from '@/components/ui/alert';

/** Title, subtitle, error and finance tabs shared by the ledger pages. */
export function LedgerHeader({ title, subtitle, active, error, children }: {
  title: string; subtitle: string; active: '/ledger/explorer' | '/ledger/mapper' | '/ledger/graphs'; error?: string; children?: React.ReactNode;
}) {
  return (
    <>
      <div className="flex flex-wrap items-start gap-4 md:px-10">
        <div className="min-w-[16rem] flex-1">
          <h1 className="font-serif text-[36px] leading-none font-bold md:text-[64px]">{title}</h1>
          <p className="mt-3 text-[17px] text-ink-soft">{subtitle}</p>
        </div>
        {children}
      </div>
      {error && <Alert variant="destructive" className="mt-4 md:mx-10"><AlertDescription>{error}</AlertDescription></Alert>}
      <div className="mt-6 md:px-10"><FinanceTabs active={active} /></div>
    </>
  );
}

export const fieldLabel = 'text-xs font-semibold tracking-[0.08em] text-ink-soft uppercase';
export const selectClass = 'h-11 w-full rounded-full border border-input bg-field px-4 text-[15px]';
