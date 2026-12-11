// Usage: DATABASE_URL=… npm run wiki:import -- <vaultDir> <layout.json> [--apply] [--as <email>] [--allow-local-images]
// Dry run unless --apply. Writes as the user with --as, else the first ADMIN_EMAILS address.
// Never migrates the database: it refuses to run while migrations are pending.
// A PGlite DATABASE_URL must not be open in a running dev server at the same time.
import { readFile } from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import { createDb, pendingMigrations, schema } from '@/db';
import { getImageStorage, LocalImageStorage, TigrisImageStorage, type ImageStorage } from '@/lib/images/storage';
import { importManual, type CodaLayout, type ImportReport } from './import-manual';

const USAGE = 'Usage: DATABASE_URL=<url> wiki:import <vaultDir> <layout.json> [--apply] [--as <email>] [--allow-local-images]';

function parseArgs(argv: string[]): { vaultDir: string; layoutFile: string; apply: boolean; as?: string; allowLocalImages: boolean } {
  const positional: string[] = [];
  let apply = false;
  let allowLocalImages = false;
  let as: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--apply') apply = true;
    else if (arg === '--allow-local-images') allowLocalImages = true;
    else if (arg === '--as') {
      as = argv[++i];
      if (!as || as.startsWith('--')) throw new Error(`--as needs an email. ${USAGE}`);
    } else if (arg.startsWith('--')) throw new Error(`Unknown option ${arg}. ${USAGE}`);
    else positional.push(arg);
  }
  if (positional.length !== 2) throw new Error(USAGE);
  return { vaultDir: positional[0], layoutFile: positional[1], apply, as, allowLocalImages };
}

function describeStorage(storage: ImageStorage): string {
  if (storage instanceof LocalImageStorage) return `local disk ${storage.baseDir}`;
  if (storage instanceof TigrisImageStorage) return `bucket ${storage.bucket}`;
  return 'unknown storage';
}

function formatReport(report: ImportReport, apply: boolean, storage: string): string {
  const depth = new Map<string, number>();
  const lines = [apply ? 'Import (applied):' : 'Import (dry run, nothing written):', `Image storage: ${storage}`, ''];
  for (const p of report.pages) {
    const d = p.parentFile === null ? 0 : (depth.get(p.parentFile) ?? 0) + 1;
    depth.set(p.file, d);
    const indent = '  '.repeat(d + 1);
    lines.push(`${indent}${p.icon ?? '·'} ${p.title}  /wiki/${p.slug}  [${p.action}]  links: ${p.internalLinks} internal, ${p.redirectedLinks.length} redirected`);
    for (const r of p.redirectedLinks) lines.push(`${indent}    ${r.target} -> ${r.to}`);
  }
  const { referenced, notInStorage, uploaded } = report.images;
  lines.push('', `Images: ${referenced} referenced, ${notInStorage} not yet in storage, ${uploaded} uploaded`);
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
  const storage = getImageStorage();
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error(`DATABASE_URL must be set (postgres://… or pglite://<folder>). ${USAGE}`);
  const usesPostgres = databaseUrl.startsWith('postgres');
  if (args.apply && usesPostgres && storage instanceof LocalImageStorage && !args.allowLocalImages) {
    throw new Error('Refusing --apply: DATABASE_URL is Postgres but images would go to local disk (no AWS_* credentials). Set them, or pass --allow-local-images.');
  }
  const db = await createDb(databaseUrl, { migrate: false });
  const pending = await pendingMigrations(db);
  if (pending.length) {
    const fix = usesPostgres ? 'deploy this branch first (the release step runs migrations)' : 'run npm run db:migrate first';
    throw new Error(`The database has ${pending.length} pending migration(s) (${pending.join(', ')}); ${fix}`);
  }
  const [actor] = await db.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, email));
  if (!actor) throw new Error(`No user with email ${email}`);
  const report = await importManual(db, { vaultDir: args.vaultDir, layout, storage, actorUserId: actor.id, apply: args.apply });
  console.log(formatReport(report, args.apply, describeStorage(storage)));
}

main().then(
  () => process.exit(0),
  (e: unknown) => {
    console.error(`wiki:import failed: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`);
    process.exit(1);
  },
);
