import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { safeBack, withParam } from '@/lib/ledger/format';

export const str = (formData: FormData, key: string) => String(formData.get(key) ?? '').trim();

/** Runs a ledger write, then goes back to the page it came from; an error comes back as ?error=. */
export async function runAndReturn(formData: FormData, work: () => Promise<unknown>): Promise<never> {
  const back = safeBack(formData.get('back'));
  try {
    await work();
  } catch (e) {
    redirect(withParam(back, 'error', e instanceof Error ? e.message : 'Something went wrong.'));
  }
  revalidatePath('/ledger', 'layout');
  redirect(back);
}
