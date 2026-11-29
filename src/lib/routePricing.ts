import {
  getLocationLabel,
  type RidePod,
  type RouteFareSummary,
  type VehicleType,
} from '../types.ts';

export const RAPIDO_BOOKING_URL = 'https://www.rapido.bike/Home';

/**
 * Campus & hostel text search queries passed to Google Maps Places / Routes APIs.
 * Note: Zero hardcoded coordinates; all geospatial geometry comes from active Maps APIs.
 */
export const CAMPUS_PLACE_QUERIES: Record<string, string> = {
  MPSTEP_MAINGATE:
    'MPSTEP Main Gate, Maulana Azad National Institute of Technology, Bhopal, Madhya Pradesh, India',
  NTB: 'New Teaching Block, Maulana Azad National Institute of Technology, Bhopal, Madhya Pradesh, India',
  MANIT_LIBRARY:
    'Central Library, Maulana Azad National Institute of Technology, Bhopal, Madhya Pradesh, India',
  NESCAFE:
    'Nescafe MANIT, Maulana Azad National Institute of Technology, Bhopal, Madhya Pradesh, India',
  HOSTEL_H1:
    'Hostel No 1, Maulana Azad National Institute of Technology, Bhopal, Madhya Pradesh, India',
  HOSTEL_H3:
    'Hostel No 3, Maulana Azad National Institute of Technology, Bhopal, Madhya Pradesh, India',
  HOSTEL_H4:
    'Hostel No 4, Maulana Azad National Institute of Technology, Bhopal, Madhya Pradesh, India',
  HOSTEL_H5:
    'Hostel No 5, Maulana Azad National Institute of Technology, Bhopal, Madhya Pradesh, India',
  PNT: 'P and T Chauraha, TT Nagar, Bhopal, Madhya Pradesh, India',
  GIRLS_HOSTEL:
    'Kalpana Chawla Bhawan Girls Hostel, MANIT, Bhopal, Madhya Pradesh, India',
};

export function getPlaceSearchQuery(locationId: string): string {
  return (
    CAMPUS_PLACE_QUERIES[locationId] ??
    `${getLocationLabel(locationId)}, MANIT Bhopal, Madhya Pradesh, India`
  );
}

export function getRouteFareId(
  pickupPoint: string,
  dropPoint: string,
  vehicleType: VehicleType
): string {
  return `${pickupPoint}__${dropPoint}__${vehicleType}`;
}

export function computeDynamicRouteFares(
  distanceMeters: number,
  durationSeconds: number
): {
  distanceKm: number;
  durationMinutes: number;
  autoFare: number;
  autoRange: [number, number];
  cabFare: number;
  cabRange: [number, number];
} {
  const safeMeters = Math.max(200, distanceMeters);
  const safeSeconds = Math.max(60, durationSeconds);
  const km = safeMeters / 1000;
  const mins = safeSeconds / 60;

  // Transparent Bhopal campus-corridor auto & cab fare bands derived from Routes API metrics
  const rawAuto = 30 + km * 15 + mins * 1.5;
  const autoFare = Math.max(40, Math.round(rawAuto / 5) * 5);
  const autoRange: [number, number] = [Math.max(35, autoFare - 10), autoFare + 15];

  const rawCab = 50 + km * 22 + mins * 2.0;
  const cabFare = Math.max(60, Math.round(rawCab / 5) * 5);
  const cabRange: [number, number] = [Math.max(55, cabFare - 15), cabFare + 20];

  return {
    distanceKm: Number(km.toFixed(2)),
    durationMinutes: Math.max(1, Math.round(mins)),
    autoFare,
    autoRange,
    cabFare,
    cabRange,
  };
}

export function parseGoogleDurationSeconds(duration: string | undefined): number {
  if (!duration) return 0;
  const match = /^(\d+(?:\.\d+)?)s$/.exec(duration.trim());
  if (!match) return 0;
  return Math.max(0, Math.round(Number(match[1])));
}

export function buildGoogleMapsDirectionsUrl(
  pickupPoint: string,
  dropPoint: string,
  originPlaceId?: string,
  destinationPlaceId?: string
): string {
  const url = new URL('https://www.google.com/maps/dir/');
  url.searchParams.set('api', '1');
  url.searchParams.set('origin', getPlaceSearchQuery(pickupPoint));
  if (originPlaceId) {
    url.searchParams.set('origin_place_id', originPlaceId);
  }
  url.searchParams.set('destination', getPlaceSearchQuery(dropPoint));
  if (destinationPlaceId) {
    url.searchParams.set('destination_place_id', destinationPlaceId);
  }
  url.searchParams.set('travelmode', 'driving');
  return url.toString();
}

export interface ResolvedVerifiedFare {
  avgFare: number;
  lastFare: number;
  sampleCount: number;
  lastProvider: string;
  updatedAt: number;
}

export function resolveVerifiedRouteFare(
  routeFares: readonly RouteFareSummary[],
  pods: readonly RidePod[],
  pickupPoint: string,
  dropPoint: string,
  vehicleType: VehicleType
): ResolvedVerifiedFare | null {
  const routeId = getRouteFareId(pickupPoint, dropPoint, vehicleType);
  const persisted = routeFares.find((r) => r.id === routeId);
  if (persisted && persisted.sampleCount > 0) {
    return {
      avgFare: Math.round(persisted.fareSum / persisted.sampleCount),
      lastFare: persisted.lastFare,
      sampleCount: persisted.sampleCount,
      lastProvider: persisted.lastProvider,
      updatedAt: persisted.updatedAt,
    };
  }

  // Fallback: aggregate any visible BOOKED/COMPLETED pods matching the exact route
  const matchingPods = pods.filter(
    (p) =>
      (p.status === 'BOOKED' || p.status === 'COMPLETED') &&
      p.pickupPoint === pickupPoint &&
      p.dropPoint === dropPoint &&
      p.vehicleType === vehicleType
  );
  if (matchingPods.length === 0) return null;

  const sorted = [...matchingPods].sort((a, b) => b.updatedAt - a.updatedAt);
  const total = matchingPods.reduce((sum, p) => sum + (p.booking?.actualFare ?? p.estimatedFare), 0);
  const latest = sorted[0];
  return {
    avgFare: Math.round(total / matchingPods.length),
    lastFare: latest.booking?.actualFare ?? latest.estimatedFare,
    sampleCount: matchingPods.length,
    lastProvider: latest.booking?.provider ?? 'Rapido',
    updatedAt: latest.updatedAt,
  };
}
