'use client';

import { Camera, MapPin } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { submitFeedbackAction } from '@/app/feedback/actions';
import { ScreenshotEditor } from '@/components/feedback/screenshot-editor';
import { Button } from '@/components/ui/button';
import { Dialog, DialogPopup, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import type { FeedbackKind } from '@/db/schema';
import { capturePage } from '@/lib/feedback/client/capture';
import { collectContext, isOverlayOpen, shouldOpenOnKey } from '@/lib/feedback/client/context';
import { flattenMarkup, type MarkupShape } from '@/lib/feedback/client/markup';
import { isStaffOnlyPath } from '@/lib/feedback/staff-paths';

/** Pin mode ("Point at something") arrives in Part 2; until then its button is not shown. */
const PINS_ENABLED = false;

const MAX_BODY = 5000;
const KINDS: Array<{ value: FeedbackKind; label: string }> = [
  { value: 'bug', label: 'Something’s wrong' },
  { value: 'idea', label: 'Idea for a feature' },
  { value: 'other', label: 'Other' },
];
const SEND_FAILED = 'Something went wrong sending your feedback. Please try again.';
const CAPTURE_FAILED = 'Couldn’t take a screenshot. You can still send without one.';

/** A screenshot belongs to the page it was taken on (`path`); elsewhere it is ignored. */
type Shot = { raw: Blob; url: string; shapes: MarkupShape[]; path: string };

const FeedbackDialogContext = createContext<{ openFeedback: (trigger?: HTMLElement | null) => void } | null>(null);

export function useFeedbackDialog() {
  const ctx = useContext(FeedbackDialogContext);
  if (!ctx) throw new Error('useFeedbackDialog must be used inside FeedbackDialogProvider');
  return ctx;
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

async function screenshotFile(shot: Shot): Promise<File> {
  let blob = shot.raw;
  if (shot.shapes.length > 0) {
    const bitmap = await createImageBitmap(shot.raw);
    try {
      blob = await flattenMarkup(bitmap, shot.shapes);
    } finally {
      bitmap.close();
    }
  }
  return new File([blob], blob.type === 'image/png' ? 'screenshot.png' : 'screenshot.webp', { type: blob.type });
}

/**
 * Holds the one Feedback dialog for the page and opens it from any `FeedbackTrigger` or the `f`
 * key. The draft lives here, outside the dialog, so it survives the dialog closing while the
 * screenshot is taken (the dialog is masked in screenshots, so it must be off screen then).
 */
export function FeedbackDialogProvider({ appVersion, children }: { appVersion: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const staffPage = isStaffOnlyPath(pathname);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<FeedbackKind | null>(null);
  const [body, setBody] = useState('');
  const [shot, setShot] = useState<Shot | null>(null);
  const pageShot = shot && shot.path === pathname && !staffPage ? shot : null;
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const triggerRef = useRef<HTMLElement | null>(null);
  const capturing = useRef(false);
  const afterClose = useRef<(() => void) | null>(null);
  const ids = useId();

  // Each screenshot's blob URL lives exactly as long as that screenshot: it is revoked when a new
  // capture or Remove/Send replaces it, or on unmount, but not when only its shapes change.
  const shotUrl = shot?.url;
  useEffect(() => (shotUrl ? () => URL.revokeObjectURL(shotUrl) : undefined), [shotUrl]);

  const openFeedback = useCallback((trigger?: HTMLElement | null) => {
    triggerRef.current = trigger ?? null;
    if (sent) setSent(false);
    setError(null);
    setOpen(true);
  }, [sent]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (open || e.defaultPrevented || !shouldOpenOnKey(e) || isOverlayOpen(document)) return;
      e.preventDefault();
      openFeedback(null);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, openFeedback]);

  async function takeScreenshot() {
    capturing.current = true;
    setNotice(null);
    // Wait until the dialog (and its backdrop) have animated out and left the page.
    await new Promise<void>((resolve) => {
      afterClose.current = resolve;
      setOpen(false);
      setTimeout(resolve, 1000);
    });
    afterClose.current = null;
    await nextFrame();
    await nextFrame();
    try {
      const raw = await capturePage();
      setShot({ raw, url: URL.createObjectURL(raw), shapes: [], path: pathname });
    } catch (e) {
      console.error('Feedback screenshot failed', e);
      setNotice(CAPTURE_FAILED);
    } finally {
      capturing.current = false;
      setOpen(true);
    }
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!kind || body.trim() === '' || sending) return;
    setSending(true);
    setError(null);
    try {
      const form = new FormData();
      form.set('kind', kind);
      form.set('body', body);
      form.set('context', JSON.stringify(collectContext(window, appVersion)));
      if (pageShot) form.set('screenshot', await screenshotFile(pageShot));
      const result = await submitFeedbackAction(form);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setKind(null);
      setBody('');
      setShot(null);
      setNotice(null);
      setSent(true);
    } catch (err) {
      console.error('Feedback send failed', err);
      setError(SEND_FAILED);
    } finally {
      setSending(false);
    }
  }

  const ctx = useMemo(() => ({ openFeedback }), [openFeedback]);
  const canSend = kind !== null && body.trim() !== '' && !sending;

  return (
    <FeedbackDialogContext.Provider value={ctx}>
      {children}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!sending || next) setOpen(next);
        }}
        onOpenChangeComplete={(isOpen) => {
          if (!isOpen) afterClose.current?.();
        }}
      >
        <DialogPopup
          data-feedback-ui
          // Closing for a screenshot leaves focus alone; otherwise it goes back to the trigger.
          finalFocus={() => (capturing.current ? false : (triggerRef.current ?? true))}
        >
          <DialogTitle>Feedback on the app</DialogTitle>
          {sent ? (
            <div className="flex flex-col gap-4">
              <p className="text-sm">
                Thanks, you can follow it under{' '}
                <Link href="/feedback/mine" className="font-semibold underline underline-offset-4" onClick={() => setOpen(false)}>
                  My feedback
                </Link>
              </p>
              <Button type="button" variant="ghost" className="self-end" onClick={() => setOpen(false)}>Close</Button>
            </div>
          ) : (
            <form onSubmit={send} className="flex flex-col gap-4">
              <fieldset className="flex flex-col gap-2" disabled={sending}>
                <legend id={`${ids}-kind`} className="sr-only">What kind of feedback is it?</legend>
                <RadioGroup aria-labelledby={`${ids}-kind`} value={kind} onValueChange={(v) => setKind(v as FeedbackKind)}>
                  {KINDS.map((k) => (
                    <div key={k.value} className="flex items-center gap-2">
                      <RadioGroupItem value={k.value} id={`${ids}-${k.value}`} />
                      <Label htmlFor={`${ids}-${k.value}`} className="font-normal">{k.label}</Label>
                    </div>
                  ))}
                </RadioGroup>
              </fieldset>
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${ids}-body`} className="sr-only">What happened, or what would help?</Label>
                <Textarea
                  id={`${ids}-body`}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  maxLength={MAX_BODY}
                  placeholder="What happened, or what would help?"
                  disabled={sending}
                  aria-describedby={`${ids}-count`}
                />
                <p id={`${ids}-count`} className="self-end text-xs text-muted-foreground">{body.length}/{MAX_BODY}</p>
              </div>

              {pageShot ? (
                <ScreenshotEditor
                  src={pageShot.url}
                  shapes={pageShot.shapes}
                  onShapesChange={(shapes) => setShot({ ...pageShot, shapes })}
                  onRemove={() => setShot(null)}
                  disabled={sending}
                />
              ) : (
                <div className="flex flex-wrap gap-2">
                  {PINS_ENABLED && (
                    <Button type="button" variant="outline" size="sm" disabled={staffPage || sending}>
                      <MapPin aria-hidden /> Point at something
                    </Button>
                  )}
                  <Button type="button" variant="outline" size="sm" disabled={staffPage || sending} onClick={takeScreenshot}>
                    <Camera aria-hidden /> Screenshot
                  </Button>
                </div>
              )}
              {staffPage && <p className="text-sm text-muted-foreground">Screenshots and pins are off on staff pages; describe it in words.</p>}
              {notice && <p className="text-sm text-muted-foreground" role="status">{notice}</p>}
              {error && <p className="text-sm text-destructive" role="alert">{error}</p>}

              <div className="flex items-end gap-3">
                <p className="flex-1 text-sm text-muted-foreground">The people who look after the app will see your name.</p>
                <Button type="submit" disabled={!canSend}>{sending ? 'Sending…' : 'Send'}</Button>
              </div>
            </form>
          )}
        </DialogPopup>
      </Dialog>
    </FeedbackDialogContext.Provider>
  );
}
