/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore v1.4 — Reactive Network & Sync Status Hook
 * Listens to browser online/offline transitions and tracks last server sync state.
 */

import { useEffect, useState } from 'react';

export interface NetworkSyncState {
  isSyncing: boolean;
  justSynced: boolean;
  lastSyncedAt: string | null;
  pendingSyncCount: number;
}

let currentSyncState: NetworkSyncState = {
  isSyncing: false,
  justSynced: false,
  lastSyncedAt: null,
  pendingSyncCount: 0,
};

let justSyncedTimeoutId: ReturnType<typeof setTimeout> | null = null;
let manualSyncHandler: (() => Promise<void>) | null = null;

const listeners = new Set<(state: NetworkSyncState) => void>();

export function updateNetworkSyncState(patch: Partial<NetworkSyncState>): void {
  currentSyncState = {
    ...currentSyncState,
    ...patch,
  };
  listeners.forEach(listener => listener(currentSyncState));
}

export function markSyncCompleted(durationMs = 3000): void {
  if (justSyncedTimeoutId) {
    clearTimeout(justSyncedTimeoutId);
    justSyncedTimeoutId = null;
  }
  updateNetworkSyncState({ justSynced: true });
  justSyncedTimeoutId = setTimeout(() => {
    justSyncedTimeoutId = null;
    updateNetworkSyncState({ justSynced: false });
  }, durationMs);
}

export function resetNetworkSyncState(): void {
  if (justSyncedTimeoutId) {
    clearTimeout(justSyncedTimeoutId);
    justSyncedTimeoutId = null;
  }
  currentSyncState = {
    isSyncing: false,
    justSynced: false,
    lastSyncedAt: null,
    pendingSyncCount: 0,
  };
  listeners.forEach(listener => listener(currentSyncState));
}

export function registerManualSyncTrigger(handler: (() => Promise<void>) | null): void {
  manualSyncHandler = handler;
}

export async function triggerManualSyncNow(): Promise<void> {
  if (manualSyncHandler) {
    await manualSyncHandler();
  }
}

export function formatSyncTimeHHmm(isoString: string | null): string | null {
  if (!isoString) return null;
  const dt = new Date(isoString);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toLocaleTimeString('es-ES', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function useNetworkStatus() {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );
  const [syncState, setSyncState] = useState<NetworkSyncState>(currentSyncState);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const handleSyncUpdate = (next: NetworkSyncState) => {
      setSyncState(next);
    };
    listeners.add(handleSyncUpdate);
    setSyncState(currentSyncState);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      listeners.delete(handleSyncUpdate);
    };
  }, []);

  const isOffline = !isOnline;
  const lastSyncedTime = formatSyncTimeHHmm(syncState.lastSyncedAt);
  const hasBannerVisible =
    isOffline || syncState.isSyncing || syncState.justSynced || syncState.pendingSyncCount > 0;

  return {
    isOnline,
    isOffline,
    isSyncing: syncState.isSyncing,
    justSynced: syncState.justSynced,
    lastSyncedAt: syncState.lastSyncedAt,
    lastSyncedTime,
    pendingSyncCount: syncState.pendingSyncCount,
    hasBannerVisible,
    triggerManualSync: triggerManualSyncNow,
  };
}
