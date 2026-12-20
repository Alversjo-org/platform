import Link from 'next/link';

export function NoLedgerData() {
  return (
    <section className="glass mt-6 rounded-[32px] p-6 md:mx-10">
      <p className="text-[17px]">Nothing synced from Fortnox yet. Connect and import on the <Link href="/fortnox" className="underline">Fortnox tab</Link>.</p>
    </section>
  );
}
