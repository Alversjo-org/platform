import { getDb } from '@/db';
import { getImageStorage } from '@/lib/images/storage';
import { getAttachmentForServing } from '@/lib/tasks/files/attachments';
import { getSessionUser, isPaidMember } from '@/lib/session';

/** Header-safe ASCII fallback: every non-printable-ASCII, quote, backslash and % becomes "_". */
function asciiFallback(name: string): string {
  return Array.from(name).map((ch) => (/[\x20-\x7e]/.test(ch) && !/["\\%]/.test(ch) ? ch : '_')).join('');
}

/**
 * Serves task attachments to paid members (and admins). Upload bytes are untrusted, so every
 * response is nosniff + sandboxed, and inline-vs-attachment comes only from the stored disposition.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return new Response('Not signed in', { status: 401 });
  if (!(await isPaidMember(user))) return new Response(null, { status: 403 });

  const { id } = await params;
  const variant = new URL(req.url).searchParams.get('variant') === 'display' ? 'display' : 'full';
  const served = await getAttachmentForServing(await getDb(), getImageStorage(), id, variant);
  if (!served) return new Response('Not found', { status: 404 });

  const { bytes, storedType, disposition, fileName } = served;
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': storedType,
      'Content-Disposition': `${disposition}; filename="${asciiFallback(fileName)}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      'X-Content-Type-Options': 'nosniff',
      // Kept on EVERY response, PDFs included. Chromium's built-in PDF viewer under a sandboxed
      // CSP has to be verified by hand (Task 18).
      'Content-Security-Policy': 'sandbox',
      'Cache-Control': 'private, no-store',
      'Content-Length': String(bytes.length),
    },
  });
}
