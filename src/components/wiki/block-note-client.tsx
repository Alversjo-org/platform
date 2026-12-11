'use client';

import dynamic from 'next/dynamic';

// BlockNote needs `window` as soon as the editor is created, so server rendering it throws
// ("window is not defined") and the page answers 500. Load both views in the browser only;
// `ssr: false` must sit in a client module, hence this wrapper.

function Placeholder({ className }: { className: string }) {
  return <div role="status" aria-busy="true" aria-label="Loading page content" className={`animate-pulse rounded-md bg-muted/40 ${className}`} />;
}

/** Read-only page content, rendered in the browser only. */
export const BlockNoteReadOnly = dynamic(() => import('./block-note-view').then((m) => m.BlockNoteReadOnly), {
  ssr: false,
  loading: () => <Placeholder className="min-h-64" />,
});

/** Page editor, rendered in the browser only. Its hidden `content` field exists once it has loaded. */
export const BlockNoteEditor = dynamic(() => import('./block-note-editor').then((m) => m.BlockNoteEditor), {
  ssr: false,
  loading: () => <Placeholder className="min-h-40" />,
});
