'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { authClient } from '@/lib/auth-client';
import { isAlreadyRegistered, isPasskeyCancel, passkeyLabel } from '@/lib/passkeys/device';
import { markPasskeyOnDevice } from '@/lib/passkeys/this-device';
import { usePasskeysAvailable } from '@/lib/passkeys/use-passkeys-available';

export function AddPasskeyButton({ first }: { first: boolean }) {
  const router = useRouter();
  const available = usePasskeysAvailable();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add() {
    setBusy(true);
    setError(null);
    const { error } = await authClient.passkey.addPasskey({ name: passkeyLabel(navigator.userAgent) });
    setBusy(false);
    if (!error || isAlreadyRegistered(error)) {
      markPasskeyOnDevice();
      return router.refresh();
    }
    if (!isPasskeyCancel(error)) setError(error.message ?? 'Could not save a passkey');
  }

  if (!available) return null; // also during hydration; every current browser supports passkeys
  return (
    <div className="space-y-2" data-feedback-private>
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={add}>
        {busy ? 'Saving…' : first ? 'Add a passkey' : 'Add a passkey on this device'}
      </Button>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
