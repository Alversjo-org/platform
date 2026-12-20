'use client';

import { useState } from 'react';
import { ImageViewer } from '@/components/wiki/image-viewer';

export type GalleryFile = { id: string; fileName: string; contentType: string; origin: 'voucher' | 'supplier_invoice' };

/** Receipt thumbnails that open full screen; PDFs and other files open in a new tab. */
export function FileGallery({ files }: { files: GalleryFile[] }) {
  const images = files.filter((f) => f.contentType.startsWith('image/'));
  const others = files.filter((f) => !f.contentType.startsWith('image/'));
  const [open, setOpen] = useState<number | null>(null);
  const src = (f: GalleryFile) => `/ledger/files/${f.id}`;
  const caption = (f: GalleryFile) => (f.origin === 'supplier_invoice' ? `${f.fileName} (from the supplier invoice)` : f.fileName);
  return (
    <div className="flex flex-col gap-3">
      {images.length > 0 && (
        <ul className="flex flex-wrap gap-3">
          {images.map((f, i) => (
            <li key={f.id}>
              <button type="button" onClick={() => setOpen(i)} className="block overflow-hidden rounded-[16px] border border-ink/10 bg-white" aria-label={`Open ${f.fileName}`}>
                {/* eslint-disable-next-line @next/next/no-img-element -- private, authenticated file route */}
                <img src={src(f)} alt={caption(f)} className="h-36 w-28 object-cover" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <ul className="flex flex-col gap-1">
          {others.map((f) => (
            <li key={f.id}><a href={src(f)} target="_blank" rel="noopener" className="text-[15px] underline underline-offset-4">{caption(f)}</a></li>
          ))}
        </ul>
      )}
      {open !== null && <ImageViewer slides={images.map((f) => ({ src: src(f), caption: caption(f) }))} index={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
