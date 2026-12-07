import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, schema } from '@/db';
import { LocalImageStorage } from '@/lib/images/storage';
import { createTask, TaskNotFoundError } from '../service';
import { listActivity } from '../activity';
import {
  addAttachment, removeAttachment, getAttachmentForServing,
  MAX_FILE_BYTES, MAX_FILES_PER_TASK,
  FileTooLargeError, TooManyFilesError, EmptyFileError, UnreadableImageError, AttachmentNotFoundError,
} from './attachments';

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true }))); });

async function setup() {
  const db = await createDb('pglite://memory');
  await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
  const t = await createTask(db, { description: 'Task', createdByUserId: 'u1' });
  const dir = await mkdtemp(join(tmpdir(), 'attach-'));
  dirs.push(dir);
  return { db, taskId: t.id, storage: new LocalImageStorage(dir), dir };
}
const stored = async (dir: string) => readdir(join(dir, 'task-files')).catch(() => [] as string[]);
const rows = async (db: Awaited<ReturnType<typeof setup>>['db']) => db.select().from(schema.taskAttachment);

type Gps = { latRef: string; lat: string; lonRef: string; lon: string };
async function jpeg(opts: { gps?: Gps; width?: number; height?: number; orientation?: number } = {}): Promise<Buffer> {
  let img = sharp({ create: { width: opts.width ?? 8, height: opts.height ?? 8, channels: 3, background: '#888' } }).jpeg();
  const exif: Record<string, Record<string, string>> = {};
  if (opts.gps) exif.IFD3 = { GPSLatitudeRef: opts.gps.latRef, GPSLatitude: opts.gps.lat, GPSLongitudeRef: opts.gps.lonRef, GPSLongitude: opts.gps.lon };
  if (Object.keys(exif).length) img = img.withExif(exif);
  if (opts.orientation) img = img.withMetadata({ orientation: opts.orientation });
  return img.toBuffer();
}
const onSite: Gps = { latRef: 'N', lat: '57/1 37/1 22/1', lonRef: 'E', lon: '14/1 55/1 39/1' };
const offSite: Gps = { latRef: 'N', lat: '59/1 20/1 0/1', lonRef: 'E', lon: '18/1 4/1 0/1' };
const file = (name: string, bytes: Buffer, declaredType = 'application/octet-stream') => ({ name, bytes, declaredType });

describe('tasks/files/attachments', () => {
  it('rejects a 26 MB file before storing anything', async () => {
    const { db, taskId, storage, dir } = await setup();
    await expect(addAttachment(db, storage, { taskId, file: file('big.bin', Buffer.alloc(26 * 1024 * 1024, 1)), actorUserId: 'u1' }))
      .rejects.toBeInstanceOf(FileTooLargeError);
    expect(MAX_FILE_BYTES).toBe(25 * 1024 * 1024);
    expect(await stored(dir)).toEqual([]);
    expect(await rows(db)).toHaveLength(0);
  });

  it('rejects an empty file', async () => {
    const { db, taskId, storage } = await setup();
    await expect(addAttachment(db, storage, { taskId, file: file('e.txt', Buffer.alloc(0)), actorUserId: 'u1' }))
      .rejects.toBeInstanceOf(EmptyFileError);
  });

  it('rejects the 21st file', async () => {
    const { db, taskId, storage } = await setup();
    expect(MAX_FILES_PER_TASK).toBe(20);
    for (let n = 0; n < 20; n++) await addAttachment(db, storage, { taskId, file: file(`f${n}.txt`, Buffer.from('x')), actorUserId: 'u1' });
    await expect(addAttachment(db, storage, { taskId, file: file('f21.txt', Buffer.from('x')), actorUserId: 'u1' }))
      .rejects.toBeInstanceOf(TooManyFilesError);
    expect(await rows(db)).toHaveLength(20);
  }, 60_000);

  it('takes the per-task advisory lock before counting (deterministic order check)', async () => {
    const { db, taskId, storage } = await setup();
    const log: string[] = [];
    const wrapped = new Proxy(db, {
      get(target, prop, recv) {
        if (prop !== 'transaction') return Reflect.get(target, prop, recv);
        return (fn: (tx: unknown) => Promise<unknown>, ...rest: unknown[]) =>
          (target.transaction as (...a: unknown[]) => Promise<unknown>)((tx: Record<string, unknown>) => fn(new Proxy(tx, {
            get(t, p, r) {
              const v = Reflect.get(t, p, r);
              if (p === 'execute') return (q: unknown, ...a: unknown[]) => { log.push('execute'); return (v as (...x: unknown[]) => unknown).call(t, q, ...a); };
              if (p === 'select') return (...a: unknown[]) => { log.push('select'); return (v as (...x: unknown[]) => unknown).apply(t, a); };
              return v;
            },
          })), ...rest);
      },
    }) as typeof db;
    await addAttachment(wrapped, storage, { taskId, file: file('a.txt', Buffer.from('x')), actorUserId: 'u1' });
    expect(log[0]).toBe('execute'); // pg_advisory_xact_lock, before the task lookup and the count
    expect(log.indexOf('execute')).toBeLessThan(log.indexOf('select'));
  });

  // PGlite serialises transactions internally, so the PGlite run below does NOT prove the lock works;
  // it only proves something against a real Postgres (DATABASE_URL=postgres://...).
  it.skipIf(!process.env.DATABASE_URL?.startsWith('postgres://'))('concurrent uploads cannot exceed the limit (real Postgres)', async () => {
    const db = await createDb(process.env.DATABASE_URL);
    const uid = `u-${Date.now()}`;
    await db.insert(schema.user).values({ id: uid, email: `${uid}@example.org` });
    const t = await createTask(db, { description: 'Task', createdByUserId: uid });
    const dir = await mkdtemp(join(tmpdir(), 'attach-')); dirs.push(dir);
    const storage = new LocalImageStorage(dir);
    const results = await Promise.allSettled(Array.from({ length: 24 }, (_, n) =>
      addAttachment(db, storage, { taskId: t.id, file: file(`f${n}.txt`, Buffer.from('x')), actorUserId: uid })));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(20);
    expect(await stored(dir)).toHaveLength(20);
    await db.delete(schema.task).where(eq(schema.task.id, t.id));
  }, 60_000);

  it('concurrent uploads cannot exceed the limit (PGlite; does not prove the lock)', async () => {
    const { db, taskId, storage, dir } = await setup();
    const results = await Promise.allSettled(Array.from({ length: 24 }, (_, n) =>
      addAttachment(db, storage, { taskId, file: file(`f${n}.txt`, Buffer.from('x')), actorUserId: 'u1' })));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(20);
    expect(await rows(db)).toHaveLength(20);
    expect(await stored(dir)).toHaveLength(20);
  }, 60_000);

  it('unknown task throws TaskNotFoundError and leaves no objects', async () => {
    const { db, storage, dir } = await setup();
    await expect(addAttachment(db, storage, { taskId: 'nope', file: file('a.txt', Buffer.from('x')), actorUserId: 'u1' }))
      .rejects.toBeInstanceOf(TaskNotFoundError);
    expect(await stored(dir)).toEqual([]);
  });

  it('on-site GPS is stored as a location and stripped from both files', async () => {
    const { db, taskId, storage } = await setup();
    const a = await addAttachment(db, storage, { taskId, file: file('p.jpg', await jpeg({ gps: onSite }), 'image/jpeg'), actorUserId: 'u1' });
    expect(a.takenLat).toBeCloseTo(57.6228, 3);
    expect(a.takenLon).toBeCloseTo(14.9275, 3);
    expect(a.contentType).toBe('image/webp');
    expect(a.displayKey).toBeTruthy();
    for (const key of [a.storageKey, a.displayKey!]) {
      expect(key.startsWith('task-files/')).toBe(true);
      const buf = (await storage.get(key))!.buffer;
      const meta = await sharp(buf).metadata();
      expect(meta.format).toBe('webp');
      expect(meta.exif).toBeUndefined();
      expect(buf.includes(Buffer.from('GPS'))).toBe(false);
    }
  });

  it('off-site photo stores no location', async () => {
    const { db, taskId, storage } = await setup();
    const a = await addAttachment(db, storage, { taskId, file: file('p.jpg', await jpeg({ gps: offSite }), 'image/jpeg'), actorUserId: 'u1' });
    expect(a.takenLat).toBeNull();
    expect(a.takenLon).toBeNull();
  });

  it('bakes EXIF orientation into the pixels', async () => {
    const { db, taskId, storage } = await setup();
    const a = await addAttachment(db, storage, { taskId, file: file('p.jpg', await jpeg({ width: 40, height: 20, orientation: 6 }), 'image/jpeg'), actorUserId: 'u1' });
    const meta = await sharp((await storage.get(a.storageKey))!.buffer).metadata();
    expect([meta.width, meta.height]).toEqual([20, 40]);
  });

  it('stores HEIC as WebP', async () => {
    const { db, taskId, storage } = await setup();
    const bytes = readFileSync(join(process.cwd(), 'src/lib/images/fixtures/two-tone.heic'));
    const a = await addAttachment(db, storage, { taskId, file: file('p.heic', bytes, 'image/heic'), actorUserId: 'u1' });
    expect(a.contentType).toBe('image/webp');
    expect((await sharp((await storage.get(a.storageKey))!.buffer).metadata()).format).toBe('webp');
  });

  it('a corrupt image throws UnreadableImageError and stores nothing', async () => {
    const { db, taskId, storage, dir } = await setup();
    const bad = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('garbage garbage garbage')]);
    await expect(addAttachment(db, storage, { taskId, file: file('x.png', bad, 'image/png'), actorUserId: 'u1' }))
      .rejects.toBeInstanceOf(UnreadableImageError);
    expect(await stored(dir)).toEqual([]);
    expect(await rows(db)).toHaveLength(0);
  });

  it('rejects an image over the pixel cap with UnreadableImageError, storing nothing', async () => {
    const { db, taskId, storage, dir } = await setup();
    const huge = await sharp({ create: { width: 12000, height: 10000, channels: 3, background: '#fff' } }).png().toBuffer();
    await expect(addAttachment(db, storage, { taskId, file: file('huge.png', huge, 'image/png'), actorUserId: 'u1' }))
      .rejects.toBeInstanceOf(UnreadableImageError);
    expect(await stored(dir)).toEqual([]);
    expect(await rows(db)).toHaveLength(0);
  }, 60_000);

  it('stores a PDF byte-identical and inline', async () => {
    const { db, taskId, storage } = await setup();
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
    const a = await addAttachment(db, storage, { taskId, file: file('doc.pdf', pdf, 'application/pdf'), actorUserId: 'u1' });
    expect(a.contentType).toBe('application/pdf');
    expect(a.disposition).toBe('inline');
    expect(a.displayKey).toBeNull();
    expect(a.size).toBe(pdf.length);
    expect((await storage.get(a.storageKey))!.buffer.equals(pdf)).toBe(true);
  });

  it('zip and html are attachments', async () => {
    const { db, taskId, storage } = await setup();
    const z = await addAttachment(db, storage, { taskId, file: file('a.zip', Buffer.from('PK\x03\x04abc'), 'application/zip'), actorUserId: 'u1' });
    const h = await addAttachment(db, storage, { taskId, file: file('a.html', Buffer.from('<html><script>alert(1)</script></html>'), 'text/html'), actorUserId: 'u1' });
    expect(z.disposition).toBe('attachment');
    expect(h.disposition).toBe('attachment');
    expect(h.contentType).not.toBe('text/html');
  });

  it('records file_added with the trimmed name, and file_removed on remove', async () => {
    const { db, taskId, storage, dir } = await setup();
    const a = await addAttachment(db, storage, { taskId, file: file('  p.jpg ', await jpeg(), 'image/jpeg'), actorUserId: 'u1' });
    expect(a.originalName).toBe('p.jpg');
    await removeAttachment(db, storage, { attachmentId: a.id, actorUserId: 'u1' });
    expect(await rows(db)).toHaveLength(0);
    expect(await stored(dir)).toEqual([]);
    const acts = await listActivity(db, taskId);
    const added = acts.find((x) => x.kind === 'file_added')!;
    expect(added.detail).toEqual({ attachmentId: a.id, name: 'p.jpg' });
    expect(acts.some((x) => x.kind === 'file_removed')).toBe(true);
    await expect(removeAttachment(db, storage, { attachmentId: a.id, actorUserId: 'u1' })).rejects.toBeInstanceOf(AttachmentNotFoundError);
  });

  it('remove survives a storage delete failure', async () => {
    const { db, taskId, storage } = await setup();
    const a = await addAttachment(db, storage, { taskId, file: file('a.txt', Buffer.from('x')), actorUserId: 'u1' });
    const failing = { put: storage.put.bind(storage), get: storage.get.bind(storage), delete: async () => { throw new Error('boom'); } };
    await expect(removeAttachment(db, failing, { attachmentId: a.id, actorUserId: 'u1' })).resolves.toBeUndefined();
    expect(await rows(db)).toHaveLength(0);
  });

  it('a DB failure leaves no row and no stray objects', async () => {
    const { db, taskId, storage, dir } = await setup();
    await expect(addAttachment(db, storage, { taskId, file: file('p.jpg', await jpeg(), 'image/jpeg'), actorUserId: 'ghost' })).rejects.toThrow();
    expect(await rows(db)).toHaveLength(0);
    expect(await stored(dir)).toEqual([]);
    expect(await db.select().from(schema.taskActivity).where(eq(schema.taskActivity.kind, 'file_added'))).toHaveLength(0);
  });

  it('serves display copy smaller than full, and null for unknown ids', async () => {
    const { db, taskId, storage } = await setup();
    const big = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#000', noise: { type: 'gaussian', mean: 128, sigma: 40 } } }).jpeg().toBuffer();
    const a = await addAttachment(db, storage, { taskId, file: file('big.jpg', big, 'image/jpeg'), actorUserId: 'u1' });
    const full = (await getAttachmentForServing(db, storage, a.id))!;
    const disp = (await getAttachmentForServing(db, storage, a.id, 'display'))!;
    expect(disp.bytes.length).toBeLessThan(full.bytes.length);
    expect((await sharp(disp.bytes).metadata()).width).toBe(1600);
    expect(full.storedType).toBe('image/webp');
    expect(full.fileName).toBe('big.webp'); // stored as WebP, so it downloads as .webp
    expect(await getAttachmentForServing(db, storage, 'nope')).toBeNull();
    await storage.delete(a.storageKey);
    expect(await getAttachmentForServing(db, storage, a.id)).toBeNull();
  }, 60_000);

  it('non-image ignores the variant', async () => {
    const { db, taskId, storage } = await setup();
    const a = await addAttachment(db, storage, { taskId, file: file('a.zip', Buffer.from('PK\x03\x04abc')), actorUserId: 'u1' });
    const r = (await getAttachmentForServing(db, storage, a.id, 'display'))!;
    expect(r.bytes.toString()).toBe('PK\x03\x04abc');
    expect(r.disposition).toBe('attachment');
  });
});
