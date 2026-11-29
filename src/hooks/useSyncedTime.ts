import { useEffect, useRef, useState } from 'react';

export interface SyncedTimeState {
  nowMs: number;
  serverOffsetMs: number;
  synced: boolean;
}

export function useSyncedTime(): SyncedTimeState {
  const offsetRef = useRef(0);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [synced, setSynced] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;

    const syncWithServer = async () => {
      try {
        const t0 = Date.now();
        const res = await fetch('/api/health', { cache: 'no-store' });
        const t1 = Date.now();
        if (!res.ok) return;
        const data = (await res.json()) as { timestamp?: number };
        if (typeof data.timestamp === 'number' && Number.isFinite(data.timestamp)) {
          const midpoint = Math.round((t0 + t1) / 2);
          const nextOffset = data.timestamp - midpoint;
          if (!cancelled) {
            offsetRef.current = nextOffset;
            setServerOffsetMs(nextOffset);
            setSynced(true);
            setNowMs(Date.now() + nextOffset);
          }
        }
      } catch {
        // Fallback smoothly to device clock if offline or unreachable
      }
    };

    void syncWithServer();

    const resyncTimer = window.setInterval(() => {
      void syncWithServer();
    }, 60_000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncWithServer();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    // Tick every 1 second aligned cleanly to real-time second boundaries
    let tickTimeout: number | null = null;
    const scheduleNextTick = () => {
      const current = Date.now() + offsetRef.current;
      setNowMs(current);
      const msUntilNextSecond = 1000 - (current % 1000) + 12;
      tickTimeout = window.setTimeout(scheduleNextTick, msUntilNextSecond);
    };
    scheduleNextTick();

    return () => {
      cancelled = true;
      window.clearInterval(resyncTimer);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (tickTimeout !== null) {
        window.clearTimeout(tickTimeout);
      }
    };
  }, []);

  return { nowMs, serverOffsetMs, synced };
}
