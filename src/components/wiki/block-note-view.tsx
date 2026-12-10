'use client';

import { useMemo, useRef, useState, type MouseEvent } from 'react';
import { useCreateBlockNote } from '@blocknote/react';
import { BlockNoteView } from '@blocknote/shadcn';
import '@blocknote/shadcn/style.css';
import { collectImages } from '@/lib/wiki/images';
import { ImageViewer } from './image-viewer';

const IMAGE_SELECTOR = '[data-content-type="image"] img';

/** Read-only render of a stored BlockNote document. BlockNote's view APIs are client-only. */
export function BlockNoteReadOnly({ content }: { content: unknown }) {
  const blocks = Array.isArray(content) && content.length > 0 ? (content as never) : undefined;
  const editor = useCreateBlockNote({ initialContent: blocks });
  const slides = useMemo(() => collectImages(content), [content]);
  const containerRef = useRef<HTMLDivElement>(null);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  function onClick(e: MouseEvent<HTMLDivElement>) {
    const target = e.target;
    if (!(target instanceof HTMLImageElement) || !target.matches(IMAGE_SELECTOR)) return;
    const imgs = Array.from(containerRef.current?.querySelectorAll(IMAGE_SELECTOR) ?? []);
    const i = imgs.indexOf(target);
    if (i >= 0 && i < slides.length) setViewerIndex(i);
  }

  return (
    <div ref={containerRef} onClick={onClick} className="manual-read [&_[data-content-type=image]_img]:cursor-zoom-in">
      <BlockNoteView editor={editor} editable={false} theme="light" />
      {viewerIndex !== null && (
        <ImageViewer slides={slides} index={viewerIndex} onClose={() => setViewerIndex(null)} />
      )}
    </div>
  );
}
