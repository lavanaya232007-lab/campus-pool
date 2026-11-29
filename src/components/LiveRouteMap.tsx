import { useEffect, useRef, useState } from 'react';
import {
  APIProvider,
  Map as GoogleMap,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { getPlaceSearchQuery } from '../lib/routePricing.ts';

interface LiveRouteMapProps {
  pickupPoint: string;
  dropPoint: string;
  originPlaceId?: string;
  destinationPlaceId?: string;
}

interface RouteOverlayProps {
  pickupPoint: string;
  dropPoint: string;
  originPlaceId?: string;
  destinationPlaceId?: string;
  onStatusChange: (msg: string | null) => void;
}

interface MapsPolylineLike {
  setMap: (map: unknown) => void;
  setOptions: (options: {
    strokeColor?: string;
    strokeWeight?: number;
    strokeOpacity?: number;
  }) => void;
}

function RouteOverlay({
  pickupPoint,
  dropPoint,
  originPlaceId,
  destinationPlaceId,
  onStatusChange,
}: RouteOverlayProps) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<MapsPolylineLike[]>([]);

  useEffect(() => {
    if (!map || !routesLib || !pickupPoint || !dropPoint || pickupPoint === dropPoint) return;

    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];
    onStatusChange('Computing live Google Maps route...');

    let cancelled = false;
    const request = {
      origin: originPlaceId ? { placeId: originPlaceId } : getPlaceSearchQuery(pickupPoint),
      destination: destinationPlaceId
        ? { placeId: destinationPlaceId }
        : getPlaceSearchQuery(dropPoint),
      travelMode: 'DRIVING',
      fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
    };

    const RouteClass = (routesLib as unknown as {
      Route?: {
        computeRoutes: (req: typeof request) => Promise<{
          routes?: Array<{
            distanceMeters?: number;
            durationMillis?: number;
            viewport?: unknown;
            createPolylines: () => MapsPolylineLike[];
          }>;
        }>;
      };
    }).Route;

    if (!RouteClass?.computeRoutes) {
      onStatusChange('Routes library unavailable.');
      return;
    }

    RouteClass.computeRoutes(request)
      .then(({ routes }) => {
        if (cancelled) return;
        const primaryRoute = routes?.[0];
        if (!primaryRoute) {
          onStatusChange('Route preview not found for this pair.');
          return;
        }

        const newPolylines = primaryRoute.createPolylines();
        newPolylines.forEach((polyline) => {
          polyline.setOptions({
            strokeColor: '#1E3A8A',
            strokeWeight: 5,
            strokeOpacity: 0.9,
          });
          polyline.setMap(map);
        });
        polylinesRef.current = newPolylines;

        if (primaryRoute.viewport) {
          (map as unknown as { fitBounds: (bounds: unknown) => void }).fitBounds(
            primaryRoute.viewport
          );
        }
        onStatusChange(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : String(err);
        if (message.includes('RESOURCE_EXHAUSTED') || message.includes('OVER_QUERY_LIMIT') || message.includes('429')) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        onStatusChange('Interactive map preview could not load right now.');
      });

    return () => {
      cancelled = true;
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, [map, routesLib, pickupPoint, dropPoint, originPlaceId, destinationPlaceId, onStatusChange]);

  return null;
}

export function getClientMapsApiKey(): string {
  return (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
}

export function LiveRouteMap({
  pickupPoint,
  dropPoint,
  originPlaceId,
  destinationPlaceId,
}: LiveRouteMapProps) {
  const apiKey = getClientMapsApiKey();
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  if (!apiKey) {
    return null;
  }

  return (
    <div className="overflow-hidden rounded-[12px] border border-[rgba(20,20,19,0.12)] bg-[#F4F1EA]">
      <div className="relative h-64 w-full">
        <APIProvider apiKey={apiKey} language="en" region="IN">
          <GoogleMap
            mapId="DEMO_MAP_ID"
            defaultZoom={14}
            gestureHandling="greedy"
            disableDefaultUI={false}
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            className="h-full w-full"
          >
            <RouteOverlay
              pickupPoint={pickupPoint}
              dropPoint={dropPoint}
              originPlaceId={originPlaceId}
              destinationPlaceId={destinationPlaceId}
              onStatusChange={setStatusMessage}
            />
          </GoogleMap>
        </APIProvider>
        {statusMessage && (
          <div className="pointer-events-none absolute right-3 bottom-3 left-3 rounded-[8px] border border-[rgba(20,20,19,0.12)] bg-white/95 px-3 py-1.5 text-[11px] font-medium text-[#57534E] shadow-xs">
            {statusMessage}
          </div>
        )}
      </div>
    </div>
  );
}
