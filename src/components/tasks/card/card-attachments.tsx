import { BackField } from '@/components/tasks/card/back-field';
/* eslint-disable @next/next/no-img-element -- thumbnails come from our own /tasks/files route (variant=display) */
import { TakenHereMap } from '@/components/tasks/card/taken-here-map';
import { Button } from '@/components/ui/button';
import { removeAttachmentAction, removeLegacyImageAction, uploadAttachmentAction } from '@/app/tasks/card-actions';
import type { TaskAttachment } from '@/db/schema';

export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const isImage = (a: TaskAttachment) => a.contentType.startsWith('image/') && a.disposition === 'inline';
const isPdf = (a: TaskAttachment) => a.contentType === 'application/pdf';
const link = 'underline underline-offset-2';

export function CardAttachments({ backHref, taskId, attachments, legacyImageUrl, nameOf }: {
  backHref: string;
  taskId: string;
  attachments: TaskAttachment[];
  legacyImageUrl: string | null;
  nameOf: (userId: string | null) => string | null;
}) {
  const empty = attachments.length === 0 && !legacyImageUrl;
  return (
    <section aria-label="Attachments" className="flex flex-col gap-2 text-sm">
      <h3 className="font-medium">Attachments</h3>
      {empty && <p className="text-muted-foreground">No attachments yet.</p>}
      <ul className="flex flex-col gap-3">
        {legacyImageUrl && (
          <li className="flex items-center gap-3 rounded-md border p-2">
            <a href={legacyImageUrl} target="_blank" rel="noopener"><img src={legacyImageUrl} alt="Original task image" className="size-16 rounded object-cover" /></a>
            <div className="min-w-0 flex-1">Original image</div>
            <form action={removeLegacyImageAction}>
              <BackField href={backHref} />
              <input type="hidden" name="taskId" value={taskId} />
              <Button type="submit" size="sm" variant="ghost">Remove</Button>
            </form>
          </li>
        )}
        {attachments.map((a) => {
          const file = `/tasks/files/${encodeURIComponent(a.id)}`;
          const who = nameOf(a.uploadedByUserId) ?? 'A member';
          return (
            <li key={a.id} className="flex items-center gap-3 rounded-md border p-2">
              {isImage(a) && (
                <a href={file} target="_blank" rel="noopener">
                  <img src={`${file}?variant=display`} alt={a.originalName} loading="lazy" className="size-16 rounded object-cover" />
                </a>
              )}
              <div className="min-w-0 flex-1">
                {isImage(a) ? <a href={file} target="_blank" rel="noopener" className={`${link} break-all`}>{a.originalName}</a> : <span className="break-all font-medium">{a.originalName}</span>}
                <p className="text-xs text-muted-foreground">
                  {formatSize(a.size)} · {who}
                  {a.takenLat !== null && a.takenLon !== null && <span className="ml-1 rounded-full border px-1.5">Taken on the land</span>}
                </p>
                {a.takenLat !== null && a.takenLon !== null && <TakenHereMap lat={a.takenLat} lon={a.takenLon} />}
                {!isImage(a) && (
                  <p className="mt-1 flex gap-3">
                    {isPdf(a) && <a href={file} target="_blank" rel="noopener" className={link}>Open</a>}
                    <a href={file} download={a.originalName} className={link}>Download</a>
                  </p>
                )}
              </div>
              <form action={removeAttachmentAction}>
                <BackField href={backHref} />
                <input type="hidden" name="taskId" value={taskId} />
                <input type="hidden" name="attachmentId" value={a.id} />
                <Button type="submit" size="sm" variant="ghost" aria-label={`Remove ${a.originalName}`}>Remove</Button>
              </form>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-muted-foreground">Files are shared as uploaded.</p>
      <form action={uploadAttachmentAction} encType="multipart/form-data" className="flex flex-col gap-2">
        <BackField href={backHref} />
        <input type="hidden" name="taskId" value={taskId} />
        <input type="file" name="file" required aria-label="File to attach" className="text-sm" />
        <p className="text-xs text-muted-foreground">Up to 25 MB per file, 20 files.</p>
        <div><Button type="submit" size="sm" variant="outline">Upload</Button></div>
      </form>
    </section>
  );
}
