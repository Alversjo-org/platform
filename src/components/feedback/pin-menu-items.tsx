'use client';

import { useSyncExternalStore } from 'react';
import { DropdownMenuCheckboxItem } from '@/components/ui/dropdown-menu';
import { Switch } from '@/components/ui/switch';
import { getHidePins, getShowAllPins, setHidePins, setShowAllPins, subscribePinPrefs } from '@/lib/feedback/client/pin-state';

/**
 * Profile-menu toggles for pins: "Hide my notes" for everyone (kept in localStorage), and for
 * board users "Show feedback on this page" (everyone's open notes; until the tab reloads).
 */
export function PinMenuItems({ isBoard }: { isBoard: boolean }) {
  const hide = useSyncExternalStore(subscribePinPrefs, getHidePins, () => false);
  const showAll = useSyncExternalStore(subscribePinPrefs, getShowAllPins, () => false);
  return (
    <>
      <DropdownMenuCheckboxItem checked={hide} onCheckedChange={setHidePins}>Hide my notes</DropdownMenuCheckboxItem>
      {isBoard && (
        <DropdownMenuCheckboxItem checked={showAll} onCheckedChange={setShowAllPins}>Show feedback on this page</DropdownMenuCheckboxItem>
      )}
    </>
  );
}

/** "Hide my notes" as a row on the phone's More page, which has no profile menu. */
export function HideNotesRow() {
  const hide = useSyncExternalStore(subscribePinPrefs, getHidePins, () => false);
  return (
    <label className="flex min-h-12 items-center gap-3 px-[18px] py-3">
      <span className="text-base font-semibold text-ink">Hide my notes</span>
      <span className="ml-auto truncate text-sm text-ink-soft">Dots on pages</span>
      <Switch checked={hide} onCheckedChange={setHidePins} aria-label="Hide my notes" className="bg-ink-soft/30 aria-checked:bg-forest" />
    </label>
  );
}
