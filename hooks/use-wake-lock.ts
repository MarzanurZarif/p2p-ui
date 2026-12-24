'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export function useWakeLock() {
  const sentinelRef = useRef<WakeLockSentinel | null>(null);
  const wantActiveRef = useRef(false);
  const [active, setActive] = useState(false);
  const [supported, setSupported] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const isSupported =
      typeof navigator !== 'undefined' &&
      'wakeLock' in navigator &&
      typeof navigator.wakeLock?.request === 'function';
    const raf = requestAnimationFrame(() => {
      setSupported(isSupported);
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  const acquire = useCallback(async () => {
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator) || !navigator.wakeLock?.request) {
      setError('Screen Wake Lock API is unsupported in this browser.');
      return false;
    }
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      sentinelRef.current = sentinel;
      wantActiveRef.current = true;
      setActive(true);
      setError(null);
      sentinel.addEventListener('release', () => {
        setActive(false);
      });
      return true;
    } catch (err) {
      setError(
        err instanceof Error ? `Wake Lock denied: ${err.message}` : 'Unable to acquire screen Wake Lock.'
      );
      setActive(false);
      return false;
    }
  }, []);

  const release = useCallback(async () => {
    wantActiveRef.current = false;
    const s = sentinelRef.current;
    sentinelRef.current = null;
    if (s && !s.released) {
      await s.release().catch(() => {});
    }
    setActive(false);
  }, []);

  // Automatically re-acquire Wake Lock when returning to a visible tab
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && wantActiveRef.current) {
        void acquire();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      wantActiveRef.current = false;
      if (sentinelRef.current && !sentinelRef.current.released) {
        void sentinelRef.current.release().catch(() => {});
      }
    };
  }, [acquire]);

  return { supported, active, error, acquire, release };
}
