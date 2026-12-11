// Usage: npm run wiki:import -- <vaultDir> <layout.json> [--apply] [--as <email>]
// Dry run unless --apply. Writes as the user with --as, else the first ADMIN_EMAILS address.
// A PGlite DATABASE_URL must not be open in a running dev server at the same time.
import { readFile } from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import { createDb, schema } from '@/db';
import { getImageStorage } from '@/lib/images/storage';
import { importManual, type CodaLayout, type ImportReport } from './import-manual';

function parseArgs(argv: string[]): { vaultDir: string; layoutFile: string; apply: boolean; as?: string } {
  const positional: string[] = [];
  let apply = false;
  let as: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--apply') apply = true;
    else if (arg === '--as') {
      as = argv[++i];
      if (!as) throw new Error('--as needs an email');
    } else if (arg.startsWith('--')) throw new Error(`Unknown option ${arg}`);
    else positional.push(arg);
  }
  if (positional.length !== 2) throw new Error('Usage: wiki:import <vaultDir> <layout.json> [--apply] [--as <email>]');
  return { vaultDir: positional[0], layoutFile: positional[1], apply, as };
}

function formatReport(report: ImportReport, apply: boolean): string {
  const depth = new Map<string, number>();
  const lines = [apply ? 'Import (applied):' : 'Import (dry run, nothing written):'];
  for (const p of report.pages) {
    const d = p.parentFile === null ? 0 : (depth.get(p.parentFile) ?? 0) + 1;
    depth.set(p.file, d);
    lines.push(`${'  '.repeat(d + 1)}${p.icon ?? '·'} ${p.title}  /wiki/${p.slug}  [${p.action}]`);
  }
  lines.push('', `Images uploaded: ${report.imagesUploaded}`);
  lines.push(`Full-width image fallbacks: ${report.widthFallbacks.length ? report.widthFallbacks.join(', ') : 'none'}`);
  lines.push(`Tree warnings: ${report.treeWarnings.length ? '' : 'none'}`);
  for (const w of report.treeWarnings) lines.push(`  - ${w}`);
  return lines.join('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const layout = JSON.parse(await readFile(args.layoutFile, 'utf8')) as CodaLayout;
  const email = args.as ?? process.env.ADMIN_EMAILS?.split(',').map((e) => e.trim()).find(Boolean);
  if (!email) throw new Error('No actor: pass --as <email> or set ADMIN_EMAILS');
  const db = await createDb(process.env.DATABASE_URL);
  const [actor] = await db.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, email));
  if (!actor) throw new Error(`No user with email ${email}`);
  const report = await importManual(db, { vaultDir: args.vaultDir, layout, storage: getImageStorage(), actorUserId: actor.id, apply: args.apply });
  console.log(formatReport(report, args.apply));
}

main().then(
  () => process.exit(0),
  (e: unknown) => {
    console.error(`wiki:import failed: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`);
    process.exit(1);
  },
);
