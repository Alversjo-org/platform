'use client';

import { useSyncExternalStore } from 'react';
import { passkeysAvailable } from './device';

const noSubscribe = () => () => {};

/** False during server rendering and hydration, then whether this browser supports passkeys. */
export function usePasskeysAvailable(): boolean {
  return useSyncExternalStore(noSubscribe, passkeysAvailable, () => false);
}
