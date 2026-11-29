import { useEffect, useState } from 'react';
import type { RouteFareEstimateResponse } from '../types.ts';

interface CachedClientEstimate {
  data: RouteFareEstimateResponse;
  fetchedAt: number;
}

const CLIENT_CACHE_TTL_MS = 5 * 60 * 1000;
const clientEstimateCache = new Map<string, CachedClientEstimate>();

export function useRouteEstimate(pickupPoint: string, dropPoint: string) {
  const [estimate, setEstimate] = useState<RouteFareEstimateResponse | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!pickupPoint || !dropPoint || pickupPoint === dropPoint) {
      setEstimate(null);
      setLoading(false);
      return;
    }

    const cacheKey = `${pickupPoint}__${dropPoint}`;
    const cached = clientEstimateCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < CLIENT_CACHE_TTL_MS) {
      setEstimate(cached.data);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    setLoading(true);

    const run = async () => {
      try {
        const res = await fetch(
          `/api/route-estimate?pickup=${encodeURIComponent(pickupPoint)}&drop=${encodeURIComponent(dropPoint)}`,
          { signal: controller.signal }
        );
        const data = (await res.json().catch(() => null)) as RouteFareEstimateResponse | null;
        if (cancelled) return;

        // Tier 2 REST quota check
        const payloadStatus = (data as { error?: { status?: string } } | null)?.error?.status;
        if (
          res.status === 429 ||
          payloadStatus === 'RESOURCE_EXHAUSTED' ||
          data?.quotaExceeded
        ) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          setEstimate(data);
          return;
        }

        if (res.ok && data) {
          if (data.ok) {
            clientEstimateCache.set(cacheKey, { data, fetchedAt: Date.now() });
          }
          setEstimate(data);
        }
      } catch {
        // Keep previous/null state cleanly on transient abort or network hiccup
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void run();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [pickupPoint, dropPoint]);

  return { estimate, loading };
}
