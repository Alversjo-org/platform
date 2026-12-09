'use client';

import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { normaliseRect, type MarkupShape } from '@/lib/feedback/client/markup';
import { cn } from 'cn';

type Tool = MarkupShape['kind'];
type Point = { x: number; y: number };

/** Drags shorter than this (as a fraction of the image) are taken as stray taps. */
const MIN_SIZE = 0.005;

function Shape({ s }: { s: Pick<MarkupShape, 'kind' | 'x' | 'y' | 'w' | 'h'> }) {
  return s.kind === 'highlight'
    ? <rect x={s.x} y={s.y} width={s.w} height={s.h} fill="rgb(250 204 21 / 0.35)" stroke="#eab308" strokeWidth={2} vectorEffect="non-scaling-stroke" />
    : <rect x={s.x} y={s.y} width={s.w} height={s.h} fill="#000" />;
}

/**
 * The screenshot with Highlight (yellow) and Black out (solid black) rectangles drawn as SVG over
 * the image, plus Undo and Remove. Shapes are kept as fractions of the image; the dialog burns
 * them into the image (`flattenMarkup`) before sending, so blacked-out pixels never leave the browser.
 */
export function ScreenshotEditor({ src, shapes, onShapesChange, onRemove, disabled }: {
  src: string;
  shapes: MarkupShape[];
  onShapesChange: (shapes: MarkupShape[]) => void;
  onRemove: () => void;
  disabled?: boolean;
}) {
  const [tool, setTool] = useState<Tool>('highlight');
  const [draft, setDraft] = useState<{ from: Point; to: Point } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  function at(e: React.PointerEvent): Point {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  }

  function finish(e: React.PointerEvent) {
    if (!draft) return;
    const rect = normaliseRect(draft.from, at(e));
    setDraft(null);
    if (rect.w >= MIN_SIZE && rect.h >= MIN_SIZE) onShapesChange([...shapes, { kind: tool, ...rect }]);
  }

  const ordered = [...shapes.filter((s) => s.kind === 'highlight'), ...shapes.filter((s) => s.kind === 'blackout')];
  const draftRect = draft ? { kind: tool, ...normaliseRect(draft.from, draft.to) } : null;

  return (
    <div className="flex flex-col gap-2">
      <div className="relative overflow-hidden rounded-md ring-1 ring-foreground/10">
        {/* eslint-disable-next-line @next/next/no-img-element -- a local blob URL, not an optimisable image */}
        <img src={src} alt="Screenshot of the page" className="block w-full select-none" draggable={false} />
        <svg
          ref={svgRef}
          viewBox="0 0 1 1"
          preserveAspectRatio="none"
          aria-label={tool === 'highlight' ? 'Drag to highlight part of the screenshot' : 'Drag to black out part of the screenshot'}
          className={cn('absolute inset-0 size-full touch-none', disabled ? 'pointer-events-none' : 'cursor-crosshair')}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            const p = at(e);
            setDraft({ from: p, to: p });
          }}
          onPointerMove={(e) => draft && setDraft({ ...draft, to: at(e) })}
          onPointerUp={finish}
          onPointerCancel={() => setDraft(null)}
        >
          {ordered.map((s, i) => <Shape key={i} s={s} />)}
          {draftRect && <Shape s={draftRect} />}
        </svg>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Button type="button" size="sm" variant={tool === 'highlight' ? 'secondary' : 'ghost'} aria-pressed={tool === 'highlight'}
          onClick={() => setTool('highlight')} disabled={disabled}>Highlight</Button>
        <Button type="button" size="sm" variant={tool === 'blackout' ? 'secondary' : 'ghost'} aria-pressed={tool === 'blackout'}
          onClick={() => setTool('blackout')} disabled={disabled}>Black out</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => onShapesChange(shapes.slice(0, -1))}
          disabled={disabled || shapes.length === 0}>Undo</Button>
        <Button type="button" size="sm" variant="ghost" className="ml-auto" onClick={onRemove} disabled={disabled}>Remove screenshot</Button>
      </div>
    </div>
  );
}
