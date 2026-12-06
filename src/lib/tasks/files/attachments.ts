import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { TaskAttachment } from '@/db/schema';
import type { ImageStorage } from '@/lib/images/storage';
import { openImage } from '@/lib/images/open';
import { recordActivity } from '../activity';
import { TaskNotFoundError } from '../service';
import { classifyUpload, safeDownloadName } from './classify';
import { extractPhotoLocation } from './photo-location';

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_FILES_PER_TASK = 20;
const DISPLAY_WIDTH = 1600;
const FULL_MAX_SIDE = 4000;
const MAX_INPUT_PIXELS = 100_000_000;
const MAX_NAME_CODE_POINTS = 255;
const KEY_PREFIX = 'task-files/';

export class FileTooLargeError extends Error {
  constructor(message = 'File is too large (max 25 MB)') { super(message); this.name = 'FileTooLargeError'; }
}
export class TooManyFilesError extends Error {
  constructor(message = 'A task can have at most 20 files') { super(message); this.name = 'TooManyFilesError'; }
}
export class EmptyFileError extends Error {
  constructor(message = 'File is empty') { super(message); this.name = 'EmptyFileError'; }
}
export class UnreadableImageError extends Error {
  constructor(message = 'The image could not be read') { super(message); this.name = 'UnreadableImageError'; }
}
export class AttachmentNotFoundError extends Error {
  constructor(message = 'Attachment not found') { super(message); this.name = 'AttachmentNotFoundError'; }
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

function cleanName(name: string): string {
  return Array.from(name.trim()).slice(0, MAX_NAME_CODE_POINTS).join('').trim();
}

async function encodeWebp(bytes: Buffer, resize: { width: number } | { size: number }): Promise<Buffer> {
  const img = (await openImage(bytes)).rotate();
  const r = 'width' in resize
    ? img.resize({ width: resize.width, withoutEnlargement: true })
    : img.resize({ width: resize.size, height: resize.size, fit: 'inside', withoutEnlargement: true });
  return r.webp().toBuffer(); // no .withMetadata(): EXIF/GPS is dropped
}

async function processImage(bytes: Buffer): Promise<{ display: Buffer; full: Buffer }> {
  try {
    // Re-open per output: openImage for HEIC decodes pixels and sharp pipelines are single-use.
    const [display, full] = await Promise.all([
      encodeWebp(bytes, { width: DISPLAY_WIDTH }),
      encodeWebp(bytes, { size: FULL_MAX_SIDE }),
    ]);
    return { display, full };
  } catch {
    throw new UnreadableImageError();
  }
}

export async function addAttachment(
  db: Db,
  storage: ImageStorage,
  i: { taskId: string; file: { name: string; bytes: Buffer; declaredType: string }; actorUserId: string },
): Promise<TaskAttachment> {
  const { bytes } = i.file;
  if (bytes.length === 0) throw new EmptyFileError();
  if (bytes.length > MAX_FILE_BYTES) throw new FileTooLargeError();
  const name = cleanName(i.file.name);
  const cls = classifyUpload({ name, bytes, declaredType: i.file.declaredType });

  let location: { lat: number; lon: number } | null = null;
  let contentType = cls.storedType;
  const objects: Array<{ key: string; data: Buffer; type: string }> = [];
  let storageKey = KEY_PREFIX + randomUUID();
  let displayKey: string | null = null;
  let size = bytes.length;

  if (cls.isImage) {
    location = await extractPhotoLocation(bytes); // from the ORIGINAL bytes
    const { display, full } = await processImage(bytes);
    contentType = 'image/webp';
    displayKey = KEY_PREFIX + randomUUID();
    size = full.length;
    objects.push({ key: displayKey, data: display, type: 'image/webp' }, { key: storageKey, data: full, type: 'image/webp' });
  } else {
    objects.push({ key: storageKey, data: bytes, type: contentType });
  }

  const written: string[] = [];
  const cleanup = async () => {
    await Promise.all(written.map((k) => storage.delete(k).catch((e) => console.error('attachment cleanup failed', k, e))));
  };
  try {
    for (const o of objects) { await storage.put(o.key, o.data, o.type); written.push(o.key); }
    return await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'task-files:' + i.taskId}))`);
      const [t] = await tx.select({ id: schema.task.id }).from(schema.task).where(eq(schema.task.id, i.taskId));
      if (!t) throw new TaskNotFoundError();
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(schema.taskAttachment)
        .where(eq(schema.taskAttachment.taskId, i.taskId));
      if (n >= MAX_FILES_PER_TASK) throw new TooManyFilesError();
      const [row] = await tx.insert(schema.taskAttachment).values({
        id: randomUUID(), taskId: i.taskId, storageKey, displayKey, originalName: name, contentType,
        disposition: cls.isImage ? 'inline' : cls.disposition, size, uploadedByUserId: i.actorUserId,
        takenLat: location?.lat ?? null, takenLon: location?.lon ?? null,
      }).returning();
      await recordActivity(tx as unknown as Db, {
        taskId: i.taskId, actorUserId: i.actorUserId, kind: 'file_added', detail: { attachmentId: row.id, name },
      });
      return row;
    });
  } catch (e) {
    await cleanup();
    throw e;
  }
}

export async function removeAttachment(db: Db, storage: ImageStorage, i: { attachmentId: string; actorUserId: string }): Promise<void> {
  const row = await db.transaction(async (tx: Tx) => {
    const [a] = await tx.select().from(schema.taskAttachment).where(eq(schema.taskAttachment.id, i.attachmentId));
    if (!a) throw new AttachmentNotFoundError();
    await tx.delete(schema.taskAttachment).where(eq(schema.taskAttachment.id, a.id));
    await recordActivity(tx as unknown as Db, {
      taskId: a.taskId, actorUserId: i.actorUserId, kind: 'file_removed', detail: { attachmentId: a.id, name: a.originalName },
    });
    return a;
  });
  for (const key of [row.displayKey, row.storageKey]) {
    if (!key) continue;
    try { await storage.delete(key); } catch (e) { console.error('attachment storage delete failed', key, e); }
  }
}

export async function getAttachmentForServing(
  db: Db,
  storage: ImageStorage,
  id: string,
  variant: 'display' | 'full' = 'full',
): Promise<{ attachment: TaskAttachment; bytes: Buffer; storedType: string; disposition: 'inline' | 'attachment'; fileName: string } | null> {
  const [attachment] = await db.select().from(schema.taskAttachment).where(eq(schema.taskAttachment.id, id));
  if (!attachment) return null;
  const key = variant === 'display' && attachment.displayKey ? attachment.displayKey : attachment.storageKey;
  const obj = await storage.get(key);
  if (!obj) return null;
  return {
    attachment, bytes: obj.buffer, storedType: attachment.contentType,
    disposition: attachment.disposition, fileName: safeDownloadName(attachment.originalName),
  };
}
