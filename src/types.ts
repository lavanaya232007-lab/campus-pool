export type Direction = 'CAMPUS_TO_HOSTEL' | 'HOSTEL_TO_CAMPUS';

export type VehicleType = 'RAPIDO_AUTO' | 'MINI_CAB';

export type VehiclePreference = 'RAPIDO_AUTO' | 'MINI_CAB' | 'ANY';

export type PodMode = 'NOW' | 'SLOT';

export type PodStatus = 'OPEN' | 'READY_TO_BOOK' | 'BOOKED' | 'COMPLETED' | 'CANCELLED';

export interface CampusLocationOption {
  id: string;
  label: string;
  zone: 'CAMPUS' | 'HOSTEL';
}

export const CAMPUS_LOCATIONS: CampusLocationOption[] = [
  { id: 'MPSTEP_MAINGATE', label: 'MPSTEP Main Gate', zone: 'CAMPUS' },
  { id: 'NTB', label: 'NTB', zone: 'CAMPUS' },
  { id: 'MANIT_LIBRARY', label: 'MANIT Library', zone: 'CAMPUS' },
  { id: 'NESCAFE', label: 'Nescafe', zone: 'CAMPUS' },
  { id: 'HOSTEL_H1', label: 'Hostel H1', zone: 'HOSTEL' },
  { id: 'HOSTEL_H3', label: 'Hostel H3', zone: 'HOSTEL' },
  { id: 'HOSTEL_H4', label: 'Hostel H4', zone: 'HOSTEL' },
  { id: 'HOSTEL_H5', label: 'Hostel H5', zone: 'HOSTEL' },
  { id: 'PNT', label: 'PNT', zone: 'HOSTEL' },
  { id: 'GIRLS_HOSTEL', label: "Girl's Hostel", zone: 'HOSTEL' },
];

export const COLLEGE_LOCATIONS = CAMPUS_LOCATIONS.filter((l) => l.zone === 'CAMPUS');
export const HOSTEL_LOCATIONS = CAMPUS_LOCATIONS.filter((l) => l.zone === 'HOSTEL');

export function getLocationLabel(id: string): string {
  return CAMPUS_LOCATIONS.find((l) => l.id === id)?.label ?? id;
}

export function getLocationZone(id: string): 'CAMPUS' | 'HOSTEL' {
  return CAMPUS_LOCATIONS.find((l) => l.id === id)?.zone ?? 'CAMPUS';
}

export function deriveRouteDirection(pickupPoint: string, dropPoint: string): Direction {
  const pickupZone = getLocationZone(pickupPoint);
  const dropZone = getLocationZone(dropPoint);
  if (pickupZone === 'HOSTEL' && dropZone === 'CAMPUS') return 'HOSTEL_TO_CAMPUS';
  if (pickupZone === 'HOSTEL') return 'HOSTEL_TO_CAMPUS';
  return 'CAMPUS_TO_HOSTEL';
}

export function getRouteZoneSummary(
  pickupPoint: string,
  dropPoint: string
): { label: string; toneClass: string } {
  const pZone = getLocationZone(pickupPoint);
  const dZone = getLocationZone(dropPoint);
  if (pZone === 'CAMPUS' && dZone === 'HOSTEL') {
    return { label: 'College → Hostel', toneClass: 'font-medium text-[#1E3A8A]' };
  }
  if (pZone === 'HOSTEL' && dZone === 'CAMPUS') {
    return { label: 'Hostel → College', toneClass: 'font-medium text-[#0F766E]' };
  }
  if (pZone === 'CAMPUS' && dZone === 'CAMPUS') {
    return { label: 'College → College', toneClass: 'font-medium text-[#57534E]' };
  }
  return { label: 'Hostel → Hostel', toneClass: 'font-medium text-amber-700' };
}

export const VEHICLE_SPECS: Record<
  VehicleType,
  { label: string; capacity: 3 | 4; defaultFare: number; soloFare: number }
> = {
  RAPIDO_AUTO: {
    label: 'Rapido Auto',
    capacity: 3,
    defaultFare: 120,
    soloFare: 120,
  },
  MINI_CAB: {
    label: 'Cab (Mini / Go)',
    capacity: 4,
    defaultFare: 180,
    soloFare: 180,
  },
};

export interface StudentRatingSummary {
  average: number;
  count: number;
}

export interface StudentSession {
  studentId: string;
  rollNo: string;
  displayName: string;
  email: string;
  contact?: string;
  ratingSummary?: StudentRatingSummary;
}

export interface FreeNowEntry {
  id: string;
  studentId: string;
  rollNo: string;
  displayName: string;
  direction: Direction;
  pickupPoint: string;
  dropPoint: string;
  vehiclePref: VehiclePreference;
  note: string;
  ratingSummary?: StudentRatingSummary;
  createdAt: number;
  expiresAt: number;
}

export interface PodMember {
  studentId: string;
  rollNo: string;
  displayName: string;
  role: 'HOST' | 'RIDER';
  joinedAt: number;
  contact?: string;
  ratingSummary?: StudentRatingSummary;
}

export interface PodRating {
  id: string;
  podId: string;
  fromStudentId: string;
  fromRollNo: string;
  toStudentId: string;
  toRollNo: string;
  score: number;
  comment: string;
  createdAt: number;
}

export interface DispatchMessage {
  id: string;
  studentId: string;
  rollNo: string;
  displayName: string;
  text: string;
  createdAt: number;
}

export interface BookingDetails {
  provider: 'Rapido Auto' | 'Rapido Cab' | 'Uber / Ola Cab';
  vehicleNumber: string;
  bookingOtp: string;
  actualFare: number;
  bookedByStudentId: string;
  bookedByRollNo: string;
  bookedAt: number;
}

export interface RidePod {
  id: string;
  code: string;
  mode: PodMode;
  direction: Direction;
  pickupPoint: string;
  dropPoint: string;
  vehicleType: VehicleType;
  capacity: 3 | 4;
  slotDate: string; // YYYY-MM-DD
  slotTime: string; // HH:MM
  slotTimestamp: number;
  estimatedFare: number;
  status: PodStatus;
  meetupPin: string | null;
  members: PodMember[];
  booking: BookingDetails | null;
  messages: DispatchMessage[];
  ratings: PodRating[];
  createdAt: number;
  updatedAt: number;
}

export interface RouteFareSummary {
  id: string;
  pickupPoint: string;
  dropPoint: string;
  vehicleType: VehicleType;
  lastFare: number;
  fareSum: number;
  sampleCount: number;
  lastPodId: string;
  lastProvider: 'Rapido Auto' | 'Rapido Cab' | 'Uber / Ola Cab';
  updatedAt: number;
}

export interface RouteFareEstimateResponse {
  ok: boolean;
  configured: boolean;
  source?: 'google_routes_v2' | 'cache';
  pickupId: string;
  dropId: string;
  originPlace?: {
    placeId?: string;
    name: string;
    formattedAddress?: string;
  };
  destinationPlace?: {
    placeId?: string;
    name: string;
    formattedAddress?: string;
  };
  distanceMeters?: number;
  distanceKm?: number;
  durationSeconds?: number;
  durationMinutes?: number;
  staticDurationMinutes?: number;
  fares?: {
    autoFare: number;
    autoRange: [number, number];
    cabFare: number;
    cabRange: [number, number];
  };
  quotaExceeded?: boolean;
  message?: string;
  cachedAt?: number;
}

export interface AppStateSnapshot {
  serverTime: number;
  campusDomainHint: string | null;
  freeNowQueue: FreeNowEntry[];
  pods: RidePod[];
  routeFares: RouteFareSummary[];
}
