'use client';

import Lightbox from 'yet-another-react-lightbox';
import Captions from 'yet-another-react-lightbox/plugins/captions';
import Download from 'yet-another-react-lightbox/plugins/download';
import Zoom from 'yet-another-react-lightbox/plugins/zoom';
import 'yet-another-react-lightbox/styles.css';
import 'yet-another-react-lightbox/plugins/captions.css';
import type { ViewerImage } from '@/lib/wiki/images';

/** Full-screen image viewer with zoom and download. Render only while open. */
export function ImageViewer({
  slides,
  index,
  onClose,
}: {
  slides: ViewerImage[];
  index: number;
  onClose: () => void;
}) {
  return (
    <Lightbox
      open
      close={onClose}
      index={index}
      slides={slides.map((s) => ({ src: s.src, description: s.caption ?? undefined }))}
      plugins={[Zoom, Download, Captions]}
      controller={{ closeOnBackdropClick: true }}
    />
  );
}
