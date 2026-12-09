'use client';

import { Camera, MapPin } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { submitFeedbackAction } from '@/app/feedback/actions';
import { DraftBar } from '@/components/feedback/draft-bar';
import { PinMode, type PickedPin } from '@/components/feedback/pin-mode';
import { ScreenshotEditor } from '@/components/feedback/screenshot-editor';
import { Button } from '@/components/ui/button';
import { Dialog, DialogPopup, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import type { FeedbackKind } from '@/db/schema';
import { capturePage } from '@/lib/feedback/client/capture';
import { collectContext, isOverlayOpen, pinModeLeft, shouldOpenOnKey } from '@/lib/feedback/client/context';
import { keepDraft, keptDraft, pointsElsewhere } from '@/lib/feedback/client/draft';
import { flattenMarkup, type MarkupShape } from '@/lib/feedback/client/markup';
import { PINS_CHANGED_EVENT } from '@/lib/feedback/client/pin-state';
import { FEEDBACK_KINDS } from '@/lib/feedback/labels';
import { isStaffOnlyPath } from '@/lib/feedback/staff-paths';

const MAX_BODY = 5000;
const KINDS = FEEDBACK_KINDS;
const SEND_FAILED = 'Something went wrong sending your feedback. Please try again.';
const CAPTURE_FAILED = 'Couldn’t take a screenshot. You can still send without one.';

/** A pin belongs to the page it was set on (`path`); elsewhere it is ignored. */
type Pin = PickedPin & { path: string };
/**
 * A screenshot belongs to the page it was taken on (`path`); elsewhere it is ignored. `pinMark`
 * is where `pinOf` (the pin set when it was taken) sat on it, as fractions of the image.
 */
type Shot = { raw: Blob; url: string; shapes: MarkupShape[]; path: string; pinOf: Pin | null; pinMark: { x: number; y: number } | null };

const FeedbackDialogContext = createContext<{ openFeedback: (trigger?: HTMLElement | null) => void } | null>(null);

export function useFeedbackDialog() {
  const ctx = useContext(FeedbackDialogContext);
  if (!ctx) throw new Error('useFeedbackDialog must be used inside FeedbackDialogProvider');
  return ctx;
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** Where the pin's click point is in the viewport now, as fractions of it; null when off screen. */
function pinMark(pin: Pin | null): { x: number; y: number } | null {
  if (!pin || !pin.element.isConnected) return null;
  const r = pin.element.getBoundingClientRect();
  const x = (r.left + pin.anchor.offset.x * r.width) / document.documentElement.clientWidth;
  const y = (r.top + pin.anchor.offset.y * r.height) / window.innerHeight;
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
}

async function screenshotFile(shot: Shot, pin: Pin | null): Promise<File> {
  let blob = shot.raw;
  // A pin set (or removed) after the screenshot was taken isn't marked on it.
  const mark = pin && shot.pinOf === pin ? shot.pinMark : null;
  if (shot.shapes.length > 0 || mark) {
    const bitmap = await createImageBitmap(shot.raw);
    try {
      blob = await flattenMarkup(bitmap, shot.shapes, mark);
    } finally {
      bitmap.close();
    }
  }
  return new File([blob], blob.type === 'image/png' ? 'screenshot.png' : 'screenshot.webp', { type: blob.type });
}

/**
 * Holds the one Feedback dialog for the page and opens it from any `FeedbackTrigger` or the `f`
 * key. The draft lives outside the dialog, so it survives the dialog closing while the screenshot
 * is taken (the dialog is masked in screenshots, so it must be off screen then) or while the
 * member points at something; and it is kept across pages (see `draft.ts`), so the member can put
 * it aside, go to the page they mean, and point there from the draft bar.
 */
export function FeedbackDialogProvider({ appVersion, children }: { appVersion: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const staffPage = isStaffOnlyPath(pathname);
  const [open, setOpen] = useState(false);
  // Picked up from the previous page's provider (each page mounts its own).
  const [initial] = useState(() => keptDraft<Shot, Pin>());
  const [kind, setKind] = useState<FeedbackKind | null>(initial.kind as FeedbackKind | null);
  const [body, setBody] = useState(initial.body);
  const [shot, setShot] = useState<Shot | null>(initial.shot);
  const pageShot = shot && shot.path === pathname && !staffPage ? shot : null;
  const [pin, setPin] = useState<Pin | null>(initial.pin);
  const pagePin = pin && pin.path === pathname && !staffPage ? pin : null;
  // The page pin mode was started on. Leaving that page ends pin mode for good (see below).
  const [pinningOn, setPinningOn] = useState<string | null>(null);
  const pinning = pinningOn === pathname && !staffPage;
  // Navigating away mid-pin (Back, router.push) ends pin mode: cleared during render so a later
  // Back/Forward to the original page can't re-mount it without the dialog.
  if (pinModeLeft(pinningOn, pathname)) setPinningOn(null);
  // The draft is put aside while the member goes to the page they mean (the draft bar shows).
  const [parked, setParked] = useState(initial.parked);
  const [capturing, setCapturing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const triggerRef = useRef<HTMLElement | null>(null);
  // True while the dialog is closed for a screenshot or pin mode: focus then stays where it is.
  const steppedAway = useRef(false);
  const afterClose = useRef<(() => void) | null>(null);
  const ids = useId();

  // A route change ends any step-away (pin mode is cleared above), so the dialog's next close
  // returns focus to its trigger as usual.
  useEffect(() => {
    steppedAway.current = false;
  }, [pathname]);

  useEffect(() => {
    keepDraft<Shot, Pin>({ kind, body, shot, pin, parked });
  }, [kind, body, shot, pin, parked]);

  // Each screenshot's blob URL lives exactly as long as that screenshot: it is revoked when a new
  // capture or Remove/Send replaces it, but not when only its shapes change, and not when the page
  // changes (the next page's provider carries the draft on).
  const shotUrl = shot?.url;
  const lastUrl = useRef(shotUrl);
  useEffect(() => {
    const prev = lastUrl.current;
    lastUrl.current = shotUrl;
    if (prev && prev !== shotUrl) URL.revokeObjectURL(prev);
  }, [shotUrl]);

  const openFeedback = useCallback((trigger?: HTMLElement | null) => {
    triggerRef.current = trigger ?? null;
    setPinningOn(null);
    setParked(false);
    if (sent) setSent(false);
    setError(null);
    setOpen(true);
  }, [sent]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (open || pinning || e.defaultPrevented || !shouldOpenOnKey(e) || isOverlayOpen(document)) return;
      e.preventDefault();
      openFeedback(null);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, pinning, openFeedback]);

  /** Closes the dialog and waits until it (and its backdrop) have animated out and left the page. */
  async function stepAway() {
    steppedAway.current = true;
    setNotice(null);
    if (!open) return; // From the draft bar: the dialog is already closed.
    await new Promise<void>((resolve) => {
      afterClose.current = resolve;
      setOpen(false);
      setTimeout(resolve, 1000);
    });
    afterClose.current = null;
    await nextFrame();
    await nextFrame();
  }

  function comeBack() {
    steppedAway.current = false;
    setParked(false);
    setOpen(true);
  }

  /** Puts the draft aside so the member can go to the page they mean; the draft bar takes over. */
  async function park() {
    await stepAway();
    setParked(true);
  }

  async function startPinning() {
    if (pointsElsewhere(pathname)) return park();
    await stepAway();
    setParked(false);
    setPinningOn(pathname);
  }

  function endPinning(picked: PickedPin | null) {
    if (picked) setPin({ ...picked, path: pathname });
    setPinningOn(null);
    comeBack();
  }

  async function takeScreenshot() {
    if (pointsElsewhere(pathname)) return park();
    await stepAway();
    setCapturing(true); // hides the draft bar, which would be a grey box in the picture
    await nextFrame();
    try {
      const raw = await capturePage();
      setShot({ raw, url: URL.createObjectURL(raw), shapes: [], path: pathname, pinOf: pagePin, pinMark: pinMark(pagePin) });
    } catch (e) {
      console.error('Feedback screenshot failed', e);
      setNotice(CAPTURE_FAILED);
    } finally {
      setCapturing(false);
      comeBack();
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
      if (pagePin) {
        form.set('anchor', JSON.stringify(pagePin.anchor));
        if (pagePin.map) form.set('map', JSON.stringify(pagePin.map));
      }
      if (pageShot) form.set('screenshot', await screenshotFile(pageShot, pagePin));
      const result = await submitFeedbackAction(form);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setKind(null);
      setBody('');
      setShot(null);
      setPin(null);
      setNotice(null);
      setParked(false);
      setSent(true);
      window.dispatchEvent(new Event(PINS_CHANGED_EVENT));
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
      {pinning && <PinMode onPick={endPinning} onCancel={() => endPinning(null)} />}
      {parked && !open && !pinning && !capturing && (
        <DraftBar
          staffPage={staffPage}
          onPoint={startPinning}
          onScreenshot={takeScreenshot}
          onOpen={(el) => openFeedback(el)}
          onClose={() => setParked(false)}
        />
      )}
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
          // Closing for a screenshot or pin mode leaves focus alone; otherwise it goes back to the trigger.
          finalFocus={() => (steppedAway.current ? false : (triggerRef.current ?? true))}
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

              {pagePin && (
                <p className="flex items-start gap-2 text-sm">
                  <MapPin aria-hidden className="mt-0.5 size-4 shrink-0" />
                  <span className="min-w-0 flex-1 break-words">Pointing at: {pagePin.anchor.label}</span>
                  <button type="button" className="shrink-0 underline underline-offset-4 disabled:opacity-50" disabled={sending} onClick={() => setPin(null)}>
                    Remove
                  </button>
                </p>
              )}
              {pageShot && (
                <ScreenshotEditor
                  src={pageShot.url}
                  shapes={pageShot.shapes}
                  onShapesChange={(shapes) => setShot({ ...pageShot, shapes })}
                  onRemove={() => setShot(null)}
                  disabled={sending}
                />
              )}
              {(!pagePin || !pageShot) && (
                <div className="flex flex-wrap gap-2">
                  {!pagePin && !staffPage && (
                    <Button type="button" variant="outline" size="sm" disabled={sending} onClick={startPinning}>
                      <MapPin aria-hidden /> Point at something
                    </Button>
                  )}
                  {!pageShot && (
                    <Button type="button" variant="outline" size="sm" disabled={staffPage || sending} onClick={takeScreenshot}>
                      <Camera aria-hidden /> Screenshot
                    </Button>
                  )}
                </div>
              )}
              {staffPage && <p className="text-sm text-muted-foreground">Screenshots and pins are off on staff pages; describe it in words.</p>}
              {pointsElsewhere(pathname) ? (
                <p className="text-sm text-muted-foreground">To point at something or take a screenshot, we’ll keep your draft while you go to that page.</p>
              ) : (
                <p className="text-sm text-muted-foreground">
                  About another page?{' '}
                  <button type="button" className="underline underline-offset-4 disabled:opacity-50" disabled={sending} onClick={park}>
                    Go there first
                  </button>
                  {' '}and we’ll keep your draft.
                </p>
              )}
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
