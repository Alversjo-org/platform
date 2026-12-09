import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Screenshots grey out every `data-feedback-private` element and pin mode skips them, so the
 * attribute must sit on the outermost wrapper of anything showing private data. Each regex pins
 * the attribute to the specific element, not just to the file.
 */
export const PRIVATE_MARKERS: Array<{ file: string; what: string; mustContain: RegExp }> = [
  { file: 'src/app/profile/bank/page.tsx', what: 'bank account card (IBAN, clearing, account no.)', mustContain: /<Card className="max-w-md" data-feedback-private>\s*<CardHeader><CardTitle>Payout bank account/ },
  { file: 'src/app/profile/page.tsx', what: 'profile card (phone, avatar)', mustContain: /<Card className="max-w-md pt-6" data-feedback-private>/ },
  { file: 'src/app/profile/page.tsx', what: 'passkeys card', mustContain: /<Card className="mt-6 max-w-md pt-6" data-feedback-private>\s*<CardContent className="space-y-4">\s*<div>\s*<h2 className="font-medium">Passkeys/ },
  { file: 'src/components/passkeys/add-passkey-button.tsx', what: 'add passkey button wrapper', mustContain: /<div className="space-y-2" data-feedback-private>\s*<Button type="button"/ },
  { file: 'src/app/login/login-form.tsx', what: 'login page root', mustContain: /<main data-feedback-private className="flex min-h-svh/ },
  { file: 'src/app/members/member-page.tsx', what: 'contact line (email, phone)', mustContain: /<p [^>]*data-feedback-private>\{contact\}<\/p>/ },
  { file: 'src/app/members/member-page.tsx', what: 'Contact section (phone input)', mustContain: /<section [^>]*data-feedback-private>\s*<h2 className=\{label\}>Contact<\/h2>/ },
  { file: 'src/app/members/page.tsx', what: 'member email in list', mustContain: /<p [^>]*data-feedback-private>\{m\.email\}<\/p>/ },
  { file: 'src/components/app-shell.tsx', what: 'account menu email', mustContain: /<p [^>]*data-feedback-private>\{user\.email\}<\/p>/ },
  { file: 'src/app/more/page.tsx', what: 'email as the heading fallback', mustContain: /\{nickname \|\| name \|\| <span data-feedback-private>\{user\.email\}<\/span>\}<\/h1>/ },
  { file: 'src/app/more/page.tsx', what: 'email as the subtitle fallback', mustContain: /\{roles \|\| <span data-feedback-private>\{user\.email\}<\/span>\}<\/p>/ },
  { file: 'src/app/expenses/page.tsx', what: 'masked bank account line', mustContain: /<p [^>]*data-feedback-private>Paid to: \{maskedLabel/ },
  { file: 'src/app/expenses/[id]/page.tsx', what: 'outlay details (member email, paid-to account)', mustContain: /<dl [^>]*data-feedback-private>\s*<Row label="Reference">/ },
  { file: 'src/app/expenses/[id]/page.tsx', what: 'outlay description (card title)', mustContain: /<CardTitle [^>]*><span data-feedback-private>\{e\.description\}<\/span> <ExpenseStatusBadge/ },
  { file: 'src/app/expenses/[id]/page.tsx', what: 'receipt links', mustContain: /<div data-feedback-private>\s*<p [^>]*>Receipts<\/p>/ },
  { file: 'src/components/expenses/expense-form.tsx', what: 'receipt upload field', mustContain: /<div [^>]*data-feedback-private>\s*<Label htmlFor="receipts">/ },
  { file: 'src/app/expenses/settings/page.tsx', what: 'association IBAN card', mustContain: /<Card data-feedback-private>\s*<CardHeader><CardTitle>Paying account/ },
  { file: 'src/app/expenses/payments/page.tsx', what: 'waiting members list (emails)', mustContain: /<p [^>]*data-feedback-private>\s*Waiting for the member/ },
  { file: 'src/app/expenses/payments/page.tsx', what: 'payment file links', mustContain: /<TableCell [^>]*data-feedback-private><a href=\{`\/expenses\/payments\/\$\{b\.id\}\/file`\}/ },
  { file: 'src/app/expenses/review/page.tsx', what: 'member name/email cell', mustContain: /<TableCell data-feedback-private>\{e\.memberName \|\| e\.memberEmail\}<\/TableCell>/ },
  { file: 'src/app/roles/page.tsx', what: 'member email in search results', mustContain: /<span data-feedback-private className="block text-sm text-ink-soft">\{m\.email\}<\/span>/ },
  { file: 'src/app/roles/page.tsx', what: 'member email on the member view', mustContain: /<p data-feedback-private className="text-sm text-ink-soft">\{member\.email\}<\/p>/ },
  { file: 'src/app/roles/page.tsx', what: 'requester email', mustContain: /<p data-feedback-private className="text-sm text-ink-soft">\{req\.userEmail\}<\/p>/ },
  { file: 'src/app/boxes/[id]/page.tsx', what: 'box access card (member emails)', mustContain: /<Card data-feedback-private>\s*<CardHeader><CardTitle>Access<\/CardTitle>/ },
];

describe('private markers', () => {
  it.each(PRIVATE_MARKERS)('$file: $what', ({ file, mustContain }) => {
    const source = readFileSync(join(process.cwd(), file), 'utf8');
    expect(source).toMatch(mustContain);
  });
});
