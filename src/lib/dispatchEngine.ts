import {
  VEHICLE_SPECS,
  type Direction,
  type PodMember,
  type PodMode,
  type PodStatus,
  type RidePod,
  type StudentRatingSummary,
  type VehiclePreference,
  type VehicleType,
} from '../types.ts';

export const FREE_NOW_TTL_MS = 30 * 60 * 1000;
export const POD_GRACE_AFTER_SLOT_MS = 45 * 60 * 1000;

export class DispatchError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'DispatchError';
    this.code = code;
  }
}

export function generatePodCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'POD-';
  for (let i = 0; i < 4; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function generatePin(): string {
  return String(1000 + Math.floor(Math.random() * 9000));
}

export function formatTodayDate(ts: number): string {
  const dt = new Date(ts);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatHHMM(ts: number): string {
  const dt = new Date(ts);
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function parseSlotTimestamp(slotDate: string, slotTime: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(slotDate)) return null;
  if (!/^\d{2}:\d{2}$/.test(slotTime)) return null;
  const [y, m, d] = slotDate.split('-').map(Number);
  const [hh, mm] = slotTime.split(':').map(Number);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  const dt = new Date(y, m - 1, d, hh, mm, 0, 0);
  if (Number.isNaN(dt.getTime())) return null;
  // Reject calendar overflows such as 2026-02-31
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
    return null;
  }
  return dt.getTime();
}

export function computeSummary(sum: number, count: number): StudentRatingSummary {
  if (count <= 0) return { average: 0, count: 0 };
  return {
    average: Math.round((sum / count) * 10) / 10,
    count,
  };
}

export function validateProfileInput(input: {
  rollNo: string;
  displayName: string;
  contact?: string;
}): { rollNo: string; displayName: string; contact: string } {
  const rollNo = input.rollNo.trim().toUpperCase();
  const displayName = input.displayName.trim();
  const contact = (input.contact ?? '').trim();

  if (!/^[A-Z0-9\-_/]{3,24}$/.test(rollNo)) {
    throw new DispatchError(
      'INVALID_ROLL_NO',
      'Student ID / Roll Number must be 3-24 alphanumeric characters.'
    );
  }
  if (displayName.length < 2 || displayName.length > 40) {
    throw new DispatchError('INVALID_NAME', 'Name or initials must be 2-40 characters.');
  }
  if (contact && !/^[+\d\s\-()]{7,20}$/.test(contact)) {
    throw new DispatchError('INVALID_CONTACT', 'Contact number must be 7-20 phone characters.');
  }

  return { rollNo, displayName, contact };
}

export function validateEstimatedFare(
  fareRaw: number | undefined,
  vehicleType: VehicleType
): number {
  const spec = VEHICLE_SPECS[vehicleType];
  if (
    typeof fareRaw === 'number' &&
    Number.isFinite(fareRaw) &&
    fareRaw >= 30 &&
    fareRaw <= 1500
  ) {
    return Math.round(fareRaw);
  }
  return spec.defaultFare;
}

export function validateBookingInput(
  input: {
    provider: 'Rapido Auto' | 'Rapido Cab' | 'Uber / Ola Cab';
    vehicleNumber: string;
    bookingOtp: string;
    actualFare: number;
  },
  fallbackFare: number
): {
  provider: 'Rapido Auto' | 'Rapido Cab' | 'Uber / Ola Cab';
  vehicleNumber: string;
  bookingOtp: string;
  actualFare: number;
} {
  const vehicleNumber = input.vehicleNumber.trim().toUpperCase().slice(0, 24);
  const bookingOtp = input.bookingOtp.trim().slice(0, 12) || 'N/A';
  const actualFare =
    Number.isFinite(input.actualFare) && input.actualFare >= 20 && input.actualFare <= 2000
      ? Math.round(input.actualFare)
      : fallbackFare;

  if (vehicleNumber.length < 4) {
    throw new DispatchError(
      'INVALID_PLATE',
      'Enter the auto or cab plate / booking reference (min 4 chars).'
    );
  }

  return {
    provider: input.provider,
    vehicleNumber,
    bookingOtp,
    actualFare,
  };
}

export function sanitizeMessageText(text: string): string {
  const cleaned = text.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 140);
  if (!cleaned) {
    throw new DispatchError('EMPTY_MESSAGE', 'Message cannot be empty.');
  }
  return cleaned;
}

export function validateRatingInput(input: { score: number; comment: string }): {
  score: number;
  comment: string;
} {
  const score = Math.round(input.score);
  if (!Number.isFinite(score) || score < 1 || score > 5) {
    throw new DispatchError('INVALID_RATING_SCORE', 'Rating score must be between 1 and 5.');
  }
  const comment = input.comment.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 120);
  return { score, comment };
}

export function validateRoutePoints(pickupPoint: string, dropPoint: string): void {
  const p = pickupPoint.trim();
  const d = dropPoint.trim();
  if (p.length < 2 || p.length > 32 || d.length < 2 || d.length > 32) {
    throw new DispatchError('INVALID_ROUTE', 'Select valid pickup and drop locations.');
  }
  if (p === d) {
    throw new DispatchError(
      'SAME_PICKUP_DROP',
      'Pickup location and drop location cannot be the same.'
    );
  }
}

export interface MatchPodParams {
  studentId: string;
  mode: PodMode;
  direction?: Direction;
  pickupPoint: string;
  dropPoint: string;
  vehiclePref: VehiclePreference;
  targetTimestamp: number;
  excludePodIds?: ReadonlySet<string>;
}

export function findBestMatchingPod(pods: readonly RidePod[], params: MatchPodParams): RidePod | null {
  const candidates = pods.filter((pod) => {
    if (params.excludePodIds?.has(pod.id)) return false;
    if (pod.status !== 'OPEN') return false;
    if (pod.members.length >= pod.capacity) return false;
    if (pod.members.some((m) => m.studentId === params.studentId)) return false;
    if (pod.pickupPoint !== params.pickupPoint || pod.dropPoint !== params.dropPoint) return false;
    if (params.vehiclePref !== 'ANY' && pod.vehicleType !== params.vehiclePref) return false;
    const diffMs = Math.abs(pod.slotTimestamp - params.targetTimestamp);
    if (params.mode === 'NOW') {
      return pod.mode === 'NOW' || diffMs <= 20 * 60 * 1000;
    }
    return diffMs <= 20 * 60 * 1000;
  });

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const aRem = a.capacity - a.members.length;
    const bRem = b.capacity - b.members.length;
    // Prefer nearly-full pods first so students depart faster
    if (aRem !== bRem) return aRem - bRem;
    return (
      Math.abs(a.slotTimestamp - params.targetTimestamp) -
      Math.abs(b.slotTimestamp - params.targetTimestamp)
    );
  });

  return candidates[0];
}

export function computeJoinPodMembers<
  T extends { uid?: string; studentId?: string; role: 'HOST' | 'RIDER' },
>(
  existingMembers: readonly T[],
  capacity: number,
  status: PodStatus,
  joiningId: string,
  newMember: T
): { alreadyMember: boolean; nextMembers: T[]; nextStatus: PodStatus } {
  const alreadyMember = existingMembers.some(
    (m) => (m.uid ?? m.studentId) === joiningId
  );
  if (alreadyMember) {
    return {
      alreadyMember: true,
      nextMembers: [...existingMembers],
      nextStatus: status,
    };
  }
  if (status !== 'OPEN' || existingMembers.length >= capacity) {
    throw new DispatchError(
      'POD_FULL_OR_LOCKED',
      'This pod just filled up or is no longer open.'
    );
  }
  const nextMembers = [...existingMembers, newMember];
  const nextStatus: PodStatus = nextMembers.length >= capacity ? 'READY_TO_BOOK' : 'OPEN';
  return {
    alreadyMember: false,
    nextMembers,
    nextStatus,
  };
}

export function computeLeavePodState(
  members: readonly PodMember[],
  capacity: number,
  currentStatus: PodStatus,
  leavingStudentId: string
): { remaining: PodMember[]; nextHostUid: string; nextStatus: PodStatus } {
  const filtered = members.filter((m) => m.studentId !== leavingStudentId);
  const remaining = filtered.map((m, idx) => ({
    ...m,
    role: idx === 0 ? ('HOST' as const) : m.role,
  }));
  const nextHostUid =
    remaining.length > 0 ? remaining[0].studentId : members[0]?.studentId ?? leavingStudentId;
  const nextStatus: PodStatus =
    remaining.length === 0
      ? 'CANCELLED'
      : currentStatus === 'READY_TO_BOOK' && remaining.length < capacity
        ? 'OPEN'
        : currentStatus;

  return { remaining, nextHostUid, nextStatus };
}
