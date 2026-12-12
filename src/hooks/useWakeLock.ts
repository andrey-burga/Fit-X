import { useCallback, useEffect, useRef, useState } from 'react';

interface ScreenWakeLockSentinel {
  released: boolean;
  release: () => Promise<void>;
  addEventListener: (type: 'release', listener: () => void) => void;
  removeEventListener: (type: 'release', listener: () => void) => void;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request?: (type: 'screen') => Promise<ScreenWakeLockSentinel>;
  };
}

export interface UseWakeLockResult {
  isSupported: boolean;
  isActive: boolean;
}

function checkWakeLockSupport(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as unknown as NavigatorWithWakeLock;
  return 'wakeLock' in navigator && typeof nav.wakeLock?.request === 'function';
}

/**
 * Keeps the device screen awake using the Screen Wake Lock API while `enabled` is true.
 * Automatically re-acquires the lock when returning to foreground (`visibilitychange`)
 * and falls back silently when unsupported or blocked by OS power-saving policies.
 */
export function useWakeLock(enabled: boolean): UseWakeLockResult {
  const isSupported = checkWakeLockSupport();
  const [isActive, setIsActive] = useState<boolean>(false);
  const sentinelRef = useRef<ScreenWakeLockSentinel | null>(null);
  const enabledRef = useRef<boolean>(enabled);
  enabledRef.current = enabled;

  const releaseWakeLock = useCallback(async () => {
    const sentinel = sentinelRef.current;
    sentinelRef.current = null;
    if (sentinel && !sentinel.released) {
      try {
        await sentinel.release();
      } catch {
        // Silent fallback
      }
    }
    setIsActive(false);
  }, []);

  useEffect(() => {
    let isCancelled = false;

    const requestWakeLock = async () => {
      if (!enabledRef.current || !isSupported) {
        await releaseWakeLock();
        return;
      }
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      if (sentinelRef.current && !sentinelRef.current.released) {
        setIsActive(true);
        return;
      }

      try {
        const wakeLockApi = (navigator as unknown as NavigatorWithWakeLock).wakeLock;
        if (!wakeLockApi?.request) return;

        const sentinel = await wakeLockApi.request('screen');
        if (isCancelled || !enabledRef.current) {
          sentinel.release().catch(() => {});
          return;
        }

        const handleSentinelRelease = () => {
          if (sentinelRef.current === sentinel) {
            sentinelRef.current = null;
          }
          if (!isCancelled) {
            setIsActive(false);
          }
        };

        sentinel.addEventListener('release', handleSentinelRelease);
        sentinelRef.current = sentinel;
        setIsActive(true);
      } catch {
        // Silent fallback when battery saver or browser policy rejects Wake Lock
        if (!isCancelled) {
          setIsActive(false);
        }
      }
    };

    if (enabled && isSupported) {
      void requestWakeLock();
    } else {
      void releaseWakeLock();
    }

    const handleVisibilityChange = () => {
      if (typeof document === 'undefined') return;
      if (document.visibilityState === 'visible' && enabledRef.current && isSupported) {
        void requestWakeLock();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      isCancelled = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      const sentinel = sentinelRef.current;
      sentinelRef.current = null;
      if (sentinel && !sentinel.released) {
        sentinel.release().catch(() => {});
      }
      setIsActive(false);
    };
  }, [enabled, isSupported, releaseWakeLock]);

  return { isSupported, isActive };
}
