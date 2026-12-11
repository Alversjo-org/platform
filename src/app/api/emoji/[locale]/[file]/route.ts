import data from 'emojibase-data/en/data.json';
import messages from 'emojibase-data/en/messages.json';

// Serves the emoji data the icon picker needs from our own origin, so editors' browsers never
// call a third-party CDN. Only English is bundled; the picker is used with its default locale.
const FILES: Record<string, unknown> = { 'data.json': data, 'messages.json': messages };

export async function GET(_req: Request, ctx: { params: Promise<{ locale: string; file: string }> }) {
  const { locale, file } = await ctx.params;
  const body = locale === 'en' ? FILES[file] : undefined;
  if (!body) return new Response('Not found', { status: 404 });
  return Response.json(body, { headers: { 'Cache-Control': 'public, max-age=86400, immutable' } });
}
