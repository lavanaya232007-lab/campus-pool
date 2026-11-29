import { useState, type CSSProperties, type FormEvent } from 'react';
import { motion } from 'motion/react';
import { ExternalLink, MapPin } from 'lucide-react';
import { useRouteEstimate } from '../hooks/useRouteEstimate.ts';
import {
  RAPIDO_BOOKING_URL,
  buildGoogleMapsDirectionsUrl,
  resolveVerifiedRouteFare,
} from '../lib/routePricing.ts';
import { GlassSurface } from './GlassSurface.tsx';
import { LiveRouteMap, getClientMapsApiKey } from './LiveRouteMap.tsx';
import {
  CAMPUS_LOCATIONS,
  VEHICLE_SPECS,
  type PodMember,
  type RidePod,
  type RouteFareSummary,
  type StudentRatingSummary,
  type StudentSession,
} from '../types.ts';

interface ActivePodViewProps {
  pods: RidePod[];
  routeFares: RouteFareSummary[];
  student: StudentSession | null;
  onRequireAuth: (pendingAction?: () => Promise<void>) => void;
  onLeavePod: (podId: string) => Promise<void>;
  onLockPod: (podId: string) => Promise<void>;
  onBookPod: (
    podId: string,
    input: {
      provider: 'Rapido Auto' | 'Rapido Cab' | 'Uber / Ola Cab';
      vehicleNumber: string;
      bookingOtp: string;
      actualFare: number;
    }
  ) => Promise<void>;
  onCompletePod: (podId: string, status: 'COMPLETED' | 'CANCELLED') => Promise<void>;
  onSendMessage: (podId: string, text: string) => Promise<void>;
  onSubmitRating: (
    podId: string,
    input: { toStudentId: string; score: number; comment: string }
  ) => Promise<void>;
  onGoToBoard: () => void;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

function getLocationLabel(id: string): string {
  return CAMPUS_LOCATIONS.find((l) => l.id === id)?.label ?? id;
}

function formatTrustScore(summary?: StudentRatingSummary): string {
  if (!summary || summary.count === 0) return 'New rider';
  return `${summary.average.toFixed(1)}/5 (${summary.count})`;
}

const QUICK_MESSAGES = ['At Pickup Gate', 'Booking Rapido now', '2 mins away', 'Ready to board'];

interface CoRiderRatingRowProps {
  podId: string;
  member: PodMember;
  existingRating?: { score: number; comment: string };
  onSubmitRating: (
    podId: string,
    input: { toStudentId: string; score: number; comment: string }
  ) => Promise<void>;
}

function CoRiderRatingRow({
  podId,
  member,
  existingRating,
  onSubmitRating,
}: CoRiderRatingRowProps) {
  const [score, setScore] = useState<number>(5);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onSubmitRating(podId, {
        toStudentId: member.studentId,
        score,
        comment: comment.trim(),
      });
      setComment('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="border-t border-[rgba(20,20,19,0.085)] py-4 first:border-t-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs">
          <span className="font-mono font-bold text-[#141413]">{member.rollNo}</span>
          <span className="mx-1.5 text-[#8A847C]">·</span>
          <span className="font-semibold text-[#141413]">{member.displayName}</span>
          <span className="mx-1.5 text-[#8A847C]">·</span>
          <span className="font-mono font-semibold text-amber-700 tabular-nums">
            Trust: {formatTrustScore(member.ratingSummary)}
          </span>
        </div>

        {existingRating && (
          <span className="font-mono text-xs font-semibold text-[#047857] tabular-nums">
            Rated {existingRating.score}/5
          </span>
        )}
      </div>

      {existingRating ? (
        existingRating.comment ? (
          <p className="mt-1.5 text-xs text-[#57534E]">Feedback: {existingRating.comment}</p>
        ) : (
          <p className="mt-1.5 text-xs text-[#8A847C]">Feedback recorded.</p>
        )
      ) : (
        <form onSubmit={handleSubmit} className="mt-3 flex flex-wrap items-center gap-2.5">
          <div
            className="flex items-center gap-0.5 rounded-[10px] border border-[rgba(20,20,19,0.12)] bg-[#F4F1EA] p-1"
            role="group"
            aria-label={`Rating score for ${member.rollNo}`}
          >
            {[1, 2, 3, 4, 5].map((val) => (
              <button
                key={val}
                type="button"
                onClick={() => setScore(val)}
                className={`gold-btn h-7 w-7 font-mono text-xs font-bold tabular-nums ${
                  score === val
                    ? 'bg-amber-400 text-[#141413] shadow-xs'
                    : 'text-[#57534E] hover:bg-white hover:text-[#141413]'
                }`}
              >
                {val}
              </button>
            ))}
          </div>

          <input
            type="text"
            maxLength={120}
            placeholder="Optional note (e.g. On time at gate, split paid)"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            className="gold-input min-w-[200px] flex-1 border border-[rgba(20,20,19,0.16)] bg-white px-3.5 py-2 text-xs text-[#141413] placeholder:text-[#8A847C]"
          />

          <button
            type="submit"
            disabled={submitting}
            className="gold-btn bg-[#1E3A8A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#172554] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {submitting ? 'Saving...' : `Submit ${score}/5`}
          </button>
        </form>
      )}
    </div>
  );
}

export function ActivePodView({
  pods,
  routeFares,
  student,
  onRequireAuth,
  onLeavePod,
  onLockPod,
  onBookPod,
  onCompletePod,
  onSendMessage,
  onSubmitRating,
  onGoToBoard,
}: ActivePodViewProps) {
  const activePod = student
    ? (pods.find(
        (p) =>
          p.status !== 'CANCELLED' &&
          p.status !== 'COMPLETED' &&
          p.members.some((m) => m.studentId === student.studentId)
      ) ?? null)
    : null;

  const completedPods = student
    ? pods
        .filter(
          (p) =>
            p.status === 'COMPLETED' &&
            p.members.some((m) => m.studentId === student.studentId)
        )
        .sort((a, b) => b.updatedAt - a.updatedAt)
    : [];

  const [provider, setProvider] = useState<'Rapido Auto' | 'Rapido Cab' | 'Uber / Ola Cab'>(
    'Rapido Auto'
  );
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [bookingOtp, setBookingOtp] = useState('');
  const [actualFare, setActualFare] = useState<string>('');
  const [msgText, setMsgText] = useState('');
  const [showRouteMap, setShowRouteMap] = useState(false);
  const [busy, setBusy] = useState(false);

  const { estimate: routeEstimate, loading: routeLoading } = useRouteEstimate(
    activePod?.pickupPoint ?? '',
    activePod?.dropPoint ?? ''
  );
  const hasInteractiveMapKey = Boolean(getClientMapsApiKey());

  if (!student) {
    return (
      <div className="gold-card enter-up p-8">
        <div className="eyebrow">Pod Workspace</div>
        <h2 className="mt-2 font-display text-xl font-bold text-[#141413]">
          Active Pod Coordination
        </h2>
        <p className="mt-2 max-w-[60ch] text-sm leading-relaxed text-[#57534E]">
          Verify your Student ID to view your matched group, 4-digit gate meetup PIN, member
          roster, and post-ride co-rider ratings.
        </p>
        <button
          type="button"
          onClick={() => onRequireAuth()}
          className="gold-btn mt-5 bg-[#1E3A8A] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#172554] whitespace-nowrap"
        >
          Verify Student ID
        </button>
      </div>
    );
  }

  if (!activePod && completedPods.length === 0) {
    return (
      <div className="gold-card enter-up p-8">
        <div className="eyebrow">Pod Workspace</div>
        <h2 className="mt-2 font-display text-xl font-bold text-[#141413]">No Active Ride Pod</h2>
        <p className="mt-2 max-w-[60ch] text-sm leading-relaxed text-[#57534E]">
          Use Dispatch Control to mark Free Now, schedule a future Time Slot, or join an open pod on
          the Live Board.
        </p>
        <button
          type="button"
          onClick={onGoToBoard}
          className="gold-btn mt-5 bg-[#141413] px-5 py-2.5 text-xs font-semibold text-[#FAF9F6] hover:bg-[#EA580C] whitespace-nowrap"
        >
          Open Live Board
        </button>
      </div>
    );
  }

  const renderCompletedSection = () => {
    if (completedPods.length === 0) return null;

    return (
      <section className="space-y-5" data-reveal>
        <div className="flex items-center justify-between border-b border-[rgba(20,20,19,0.12)] pb-3">
          <h3 className="font-display text-base font-bold text-[#141413]">
            Completed Rides & Co-Rider Feedback
          </h3>
          <span className="font-mono text-xs font-semibold text-[#047857] tabular-nums">
            {completedPods.length} completed
          </span>
        </div>

        {completedPods.map((pod) => {
          const coRiders = pod.members.filter((m) => m.studentId !== student.studentId);
          const ratingsGiven = (pod.ratings ?? []).filter(
            (r) => r.fromStudentId === student.studentId
          );
          const ratingsReceived = (pod.ratings ?? []).filter(
            (r) => r.toStudentId === student.studentId
          );
          const remainingCount = coRiders.length - ratingsGiven.length;

          return (
            <div key={pod.id} className="gold-card p-7">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[rgba(20,20,19,0.085)] pb-3.5">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#57534E]">
                    <span className="font-mono font-bold text-[#141413]">{pod.code}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-[#141413]">
                      {getLocationLabel(pod.pickupPoint)} → {getLocationLabel(pod.dropPoint)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono font-semibold text-[#047857]">COMPLETED</span>
                  </div>
                </div>
                <span className="font-mono text-xs font-semibold text-[#57534E] tabular-nums">
                  {remainingCount === 0
                    ? 'All co-riders rated'
                    : `${remainingCount} pending ${remainingCount === 1 ? 'rating' : 'ratings'}`}
                </span>
              </div>

              <div className="mt-2">
                {coRiders.map((member) => {
                  const existing = ratingsGiven.find((r) => r.toStudentId === member.studentId);
                  return (
                    <CoRiderRatingRow
                      key={member.studentId}
                      podId={pod.id}
                      member={member}
                      existingRating={existing}
                      onSubmitRating={onSubmitRating}
                    />
                  );
                })}
              </div>

              {ratingsReceived.length > 0 && (
                <div className="mt-4 border-t border-[rgba(20,20,19,0.085)] pt-4">
                  <div className="eyebrow">Feedback Received in {pod.code}</div>
                  <div className="mt-2.5 space-y-1.5">
                    {ratingsReceived.map((r) => (
                      <div key={r.id} className="text-xs text-[#57534E]">
                        <span className="font-mono font-semibold text-[#141413]">
                          {r.fromRollNo}
                        </span>
                        <span className="mx-1.5 text-[#8A847C]">·</span>
                        <span className="font-mono font-bold text-amber-700 tabular-nums">
                          {r.score}/5
                        </span>
                        {r.comment && (
                          <>
                            <span className="mx-1.5 text-[#8A847C]">·</span>
                            <span>{r.comment}</span>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </section>
    );
  };

  if (!activePod) {
    return (
      <div className="space-y-7">
        {renderCompletedSection()}
        <div className="gold-card flex items-center justify-between gap-4 p-6">
          <div className="text-xs text-[#57534E]">
            Ready for another trip? Return to the Live Board or use Dispatch Control.
          </div>
          <button
            type="button"
            onClick={onGoToBoard}
            className="gold-btn bg-[#141413] px-5 py-2.5 text-xs font-semibold text-[#FAF9F6] hover:bg-[#EA580C] whitespace-nowrap shrink-0"
          >
            Open Live Board
          </button>
        </div>
      </div>
    );
  }

  const isHost = activePod.members.some(
    (m) => m.studentId === student.studentId && m.role === 'HOST'
  );
  const seatCount = activePod.members.length;
  const perStudentFare = Math.ceil(activePod.estimatedFare / Math.max(seatCount, 1));
  const fullCapacitySplit = Math.ceil(activePod.estimatedFare / activePod.capacity);
  const routeVerified = resolveVerifiedRouteFare(
    routeFares,
    pods,
    activePod.pickupPoint,
    activePod.dropPoint,
    activePod.vehicleType
  );
  const mapsDirectionsUrl = buildGoogleMapsDirectionsUrl(
    activePod.pickupPoint,
    activePod.dropPoint,
    routeEstimate?.originPlace?.placeId,
    routeEstimate?.destinationPlace?.placeId
  );

  const handleBookSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onBookPod(activePod.id, {
        provider,
        vehicleNumber: vehicleNumber.trim(),
        bookingOtp: bookingOtp.trim(),
        actualFare: Number(actualFare) || activePod.estimatedFare,
      });
      setVehicleNumber('');
      setBookingOtp('');
    } finally {
      setBusy(false);
    }
  };

  const handleSendMsg = async (text: string) => {
    if (!text.trim()) return;
    setBusy(true);
    try {
      await onSendMessage(activePod.id, text.trim());
      setMsgText('');
    } finally {
      setBusy(false);
    }
  };

  const statusText =
    activePod.status === 'BOOKED'
      ? 'BOOKED · EN ROUTE'
      : activePod.status === 'READY_TO_BOOK'
        ? 'READY TO BOOK'
        : `OPEN · ${seatCount}/${activePod.capacity} SEATS`;

  return (
    <div className="space-y-7">
      {/* Header Summary Strip */}
      <div
        className="gold-card enter-up p-7"
        style={{ '--stagger': '60ms' } as CSSProperties}
      >
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[rgba(20,20,19,0.085)] pb-5">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#57534E]">
              <span className="font-mono font-bold text-[#141413]">{activePod.code}</span>
              <span aria-hidden="true">·</span>
              <span
                className={
                  activePod.mode === 'NOW'
                    ? 'font-semibold text-[#EA580C]'
                    : 'font-semibold text-[#1E3A8A]'
                }
              >
                {activePod.mode === 'NOW'
                  ? 'Immediate Dispatch'
                  : `${activePod.slotDate} at ${activePod.slotTime}`}
              </span>
              <span aria-hidden="true">·</span>
              <span
                className={
                  activePod.vehicleType === 'RAPIDO_AUTO'
                    ? 'font-semibold text-amber-700'
                    : 'font-semibold text-[#1E3A8A]'
                }
              >
                {VEHICLE_SPECS[activePod.vehicleType].label}
              </span>
              <span aria-hidden="true">·</span>
              <span
                className={`font-mono font-bold ${
                  activePod.status === 'BOOKED'
                    ? 'text-[#047857]'
                    : activePod.status === 'READY_TO_BOOK'
                      ? 'text-[#EA580C]'
                      : 'text-[#1E3A8A]'
                }`}
              >
                {statusText}
              </span>
            </div>
            <h2 className="mt-2 font-display text-xl font-bold tracking-[-0.03em] text-[#141413] sm:text-2xl">
              {getLocationLabel(activePod.pickupPoint)} → {getLocationLabel(activePod.dropPoint)}
            </h2>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-[#57534E] tabular-nums">
              {routeLoading ? (
                <span>Loading Google Maps ETA...</span>
              ) : routeEstimate?.ok && routeEstimate.distanceKm ? (
                <span className="font-semibold text-[#141413]">
                  {routeEstimate.distanceKm} km · ~{routeEstimate.durationMinutes} min in traffic
                </span>
              ) : null}
              {routeVerified && (
                <span className="font-semibold text-[#047857]">
                  Student-verified avg ₹{routeVerified.avgFare} ({routeVerified.sampleCount}{' '}
                  {routeVerified.sampleCount === 1 ? 'ride' : 'rides'})
                </span>
              )}
              <a
                href={mapsDirectionsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-[#1E3A8A] hover:underline"
              >
                <MapPin className="h-3 w-3" />
                <span>Google Maps</span>
                <ExternalLink className="h-2.5 w-2.5" />
              </a>
              {hasInteractiveMapKey && (
                <button
                  type="button"
                  onClick={() => setShowRouteMap((prev) => !prev)}
                  className="font-semibold text-[#EA580C] hover:underline"
                >
                  {showRouteMap ? 'Hide Live Map' : 'Show Live Map'}
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isHost && activePod.status === 'OPEN' && seatCount >= 2 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onLockPod(activePod.id)}
                className="gold-btn bg-[#EA580C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#C2410C] whitespace-nowrap shrink-0"
              >
                Lock Pod ({seatCount}/{activePod.capacity})
              </button>
            )}
            {isHost &&
              seatCount >= 2 &&
              (activePod.status === 'BOOKED' || activePod.status === 'READY_TO_BOOK') && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onCompletePod(activePod.id, 'COMPLETED')}
                  className="gold-btn bg-[#047857] px-4 py-2 text-xs font-semibold text-white hover:bg-[#065F46] whitespace-nowrap shrink-0"
                >
                  Mark Ride Completed
                </button>
              )}
            <button
              type="button"
              disabled={busy}
              onClick={() => onLeavePod(activePod.id)}
              className="gold-btn border border-[rgba(20,20,19,0.16)] bg-white px-4 py-2 text-xs font-semibold text-[#141413] hover:border-[#141413] whitespace-nowrap shrink-0"
            >
              Leave Pod
            </button>
          </div>
        </div>

        {/* 4-Column Pod Telemetry */}
        <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div className="rounded-[12px] bg-[#141413] px-5 py-4 text-[#FAF9F6] shadow-xs">
            <div className="eyebrow !text-[#A8A29E]">Gate Meetup PIN</div>
            <div className="mt-1.5 font-mono text-2xl font-bold tracking-widest text-amber-400 tabular-nums">
              {activePod.meetupPin ?? '----'}
            </div>
          </div>
          <div className="gold-panel-inset px-5 py-4">
            <div className="eyebrow">Seats Filled</div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-[#1E3A8A] tabular-nums">
              {seatCount}/{activePod.capacity}
            </div>
          </div>
          <div className="gold-panel-inset px-5 py-4">
            <div className="eyebrow">Current Split</div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-[#047857] tabular-nums">
              ₹{perStudentFare}
            </div>
          </div>
          <div className="gold-panel-inset px-5 py-4">
            <div className="eyebrow">Full Pod Split</div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-[#141413] tabular-nums">
              ₹{fullCapacitySplit}
            </div>
          </div>
        </div>

        {showRouteMap && (
          <div className="mt-5">
            <LiveRouteMap
              pickupPoint={activePod.pickupPoint}
              dropPoint={activePod.dropPoint}
              originPlaceId={routeEstimate?.originPlace?.placeId}
              destinationPlaceId={routeEstimate?.destinationPlace?.placeId}
            />
          </div>
        )}
      </div>

      {/* Member Verification Roster + Booking Coordination */}
      <div className="grid grid-cols-1 gap-7 lg:grid-cols-2">
        {/* Roster */}
        <div
          className="gold-card enter-up p-7"
          style={{ '--stagger': '120ms' } as CSSProperties}
        >
          <h3 className="font-display text-sm font-bold text-[#141413]">
            Seat Roster & Verification
          </h3>
          <p className="mt-1.5 text-xs text-[#57534E]">
            Verify the 4-digit Meetup PIN ({activePod.meetupPin}) in person before boarding.
          </p>

          <div className="mt-5 divide-y divide-[rgba(20,20,19,0.085)] border-t border-b border-[rgba(20,20,19,0.085)]">
            {Array.from({ length: activePod.capacity }).map((_, idx) => {
              const member = activePod.members[idx];
              if (!member) {
                return (
                  <div
                    key={`empty-${idx}`}
                    className="flex items-center justify-between py-3.5 text-xs text-[#8A847C]"
                  >
                    <span className="font-mono tabular-nums">Seat 0{idx + 1}</span>
                    <span>Waiting for student...</span>
                  </div>
                );
              }
              return (
                <motion.div
                  key={member.studentId}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.15, ease: EASE_OUT_EXPO }}
                  className="flex items-center justify-between gap-3 py-3.5 text-xs"
                >
                  <div>
                    <div className="font-semibold text-[#141413]">
                      <span className="font-mono">{member.rollNo}</span> · {member.displayName}
                      <span className="mx-1.5 text-[#8A847C]">·</span>
                      <span className="font-mono font-semibold text-amber-700 tabular-nums">
                        {formatTrustScore(member.ratingSummary)}
                      </span>
                    </div>
                    {member.contact && (
                      <div className="mt-0.5 font-mono text-[11px] text-[#57534E]">
                        {member.contact}
                      </div>
                    )}
                  </div>
                  <span
                    className={`font-mono text-[11px] font-bold ${
                      member.role === 'HOST' ? 'text-[#1E3A8A]' : 'text-[#57534E]'
                    }`}
                  >
                    {member.role}
                  </span>
                </motion.div>
              );
            })}
          </div>
        </div>

        {/* Rapido / Cab Booking Panel */}
        <div
          className="gold-card enter-up p-7"
          style={{ '--stagger': '160ms' } as CSSProperties}
        >
          <h3 className="font-display text-sm font-bold text-[#141413]">
            Rapido / Cab Booking Record
          </h3>

          {activePod.booking ? (
            <motion.div
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
              className="mt-5 space-y-3.5 rounded-[12px] border border-[#047857]/30 bg-emerald-50/75 p-5 text-xs"
            >
              <div className="font-mono font-bold text-[#047857]">
                CONFIRMED · {activePod.booking.provider}
              </div>
              <div className="grid grid-cols-2 gap-3.5 pt-1">
                <div>
                  <div className="eyebrow">Vehicle / Ref</div>
                  <div className="mt-1 font-mono text-sm font-bold text-[#141413]">
                    {activePod.booking.vehicleNumber}
                  </div>
                </div>
                <div>
                  <div className="eyebrow">Ride OTP</div>
                  <div className="mt-1 font-mono text-sm font-bold text-[#141413] tabular-nums">
                    {activePod.booking.bookingOtp}
                  </div>
                </div>
                <div>
                  <div className="eyebrow">Actual Fare</div>
                  <div className="mt-1 font-mono text-sm font-bold text-[#047857] tabular-nums">
                    ₹{activePod.booking.actualFare} (₹{perStudentFare}/pax)
                  </div>
                </div>
                <div>
                  <div className="eyebrow">Booked By</div>
                  <div className="mt-1 font-mono text-sm font-semibold text-[#141413]">
                    {activePod.booking.bookedByRollNo}
                  </div>
                </div>
              </div>
            </motion.div>
          ) : (
            <form onSubmit={handleBookSubmit} className="mt-4 space-y-3.5">
              <GlassSurface
                width="100%"
                height="auto"
                borderRadius={10}
                distortionScale={-90}
                displace={0.35}
                backgroundOpacity={0.62}
                saturation={1.15}
                className="border border-[rgba(20,20,19,0.12)] bg-[#F4F1EA]/70"
                contentClassName="flex-wrap justify-between gap-2.5 px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-[#141413]">
                    Check live fare &amp; book on Rapido
                  </div>
                  <div className="font-mono text-[11px] text-[#57534E] tabular-nums">
                    {routeEstimate?.ok && routeEstimate.fares
                      ? `Maps est. ₹${
                          activePod.vehicleType === 'RAPIDO_AUTO'
                            ? `${routeEstimate.fares.autoRange[0]}–${routeEstimate.fares.autoRange[1]}`
                            : `${routeEstimate.fares.cabRange[0]}–${routeEstimate.fares.cabRange[1]}`
                        } (${routeEstimate.distanceKm} km)`
                      : `Target total ~₹${activePod.estimatedFare}`}
                    {routeVerified ? ` · Last booked ₹${routeVerified.lastFare}` : ''}
                  </div>
                </div>
                <a
                  href={RAPIDO_BOOKING_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="gold-btn inline-flex items-center gap-1.5 border border-[#EA580C]/40 bg-white px-3 py-1.5 text-[11px] font-semibold text-[#C2410C] hover:border-[#EA580C] hover:bg-orange-50 whitespace-nowrap shrink-0"
                >
                  <span>Open Rapido</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </GlassSurface>

              <p className="text-xs leading-relaxed text-[#57534E]">
                Once at least 2 riders match, one member books via Rapido/Uber/Ola and shares the
                plate number, OTP, and actual confirmed fare here.
              </p>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="provider" className="eyebrow block">
                    App / Vehicle
                  </label>
                  <select
                    id="provider"
                    value={provider}
                    onChange={(e) =>
                      setProvider(
                        e.target.value as 'Rapido Auto' | 'Rapido Cab' | 'Uber / Ola Cab'
                      )
                    }
                    className="gold-input mt-1.5 w-full border border-[rgba(20,20,19,0.16)] bg-white px-3 py-2 text-xs text-[#141413]"
                  >
                    <option value="Rapido Auto">Rapido Auto</option>
                    <option value="Rapido Cab">Rapido Cab</option>
                    <option value="Uber / Ola Cab">Uber / Ola Cab</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="actualFare" className="eyebrow block">
                    Confirmed Fare (₹)
                  </label>
                  <input
                    id="actualFare"
                    type="number"
                    min={20}
                    max={2000}
                    placeholder={String(activePod.estimatedFare)}
                    value={actualFare}
                    onChange={(e) => setActualFare(e.target.value)}
                    className="gold-input mt-1.5 w-full border border-[rgba(20,20,19,0.16)] bg-white px-3 py-2 font-mono text-xs text-[#141413]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="vehicleNumber" className="eyebrow block">
                    Vehicle Plate / Ref
                  </label>
                  <input
                    id="vehicleNumber"
                    type="text"
                    required
                    minLength={4}
                    maxLength={24}
                    placeholder="MP-04-RT-4920"
                    value={vehicleNumber}
                    onChange={(e) => setVehicleNumber(e.target.value)}
                    className="gold-input mt-1.5 w-full border border-[rgba(20,20,19,0.16)] bg-white px-3 py-2 font-mono text-xs text-[#141413] placeholder:text-[#8A847C]"
                  />
                </div>

                <div>
                  <label htmlFor="bookingOtp" className="eyebrow block">
                    Ride OTP (Optional)
                  </label>
                  <input
                    id="bookingOtp"
                    type="text"
                    maxLength={12}
                    placeholder="4821"
                    value={bookingOtp}
                    onChange={(e) => setBookingOtp(e.target.value)}
                    className="gold-input mt-1.5 w-full border border-[rgba(20,20,19,0.16)] bg-white px-3 py-2 font-mono text-xs text-[#141413] placeholder:text-[#8A847C]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy || seatCount < 2}
                className="gold-btn w-full bg-[#1E3A8A] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#172554] disabled:opacity-40 whitespace-nowrap"
              >
                {seatCount < 2 ? 'Need at least 2 riders to book' : 'Publish Booking to Pod'}
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Quick Gate Coordination Log */}
      <div className="gold-card p-7" data-reveal>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[rgba(20,20,19,0.085)] pb-4">
          <h3 className="font-display text-sm font-bold text-[#141413]">Gate Coordination Log</h3>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_MESSAGES.map((qm) => (
              <button
                key={qm}
                type="button"
                disabled={busy}
                onClick={() => handleSendMsg(qm)}
                className="gold-btn border border-[rgba(20,20,19,0.14)] bg-[#F4F1EA] px-3 py-1 text-[11px] font-medium text-[#141413] hover:border-[#1E3A8A] hover:bg-blue-50 hover:text-[#1E3A8A] whitespace-nowrap"
              >
                {qm}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 max-h-48 space-y-2.5 overflow-y-auto">
          {activePod.messages.length === 0 ? (
            <div className="py-3 text-xs text-[#8A847C]">
              No gate updates posted yet. Send a quick status above.
            </div>
          ) : (
            activePod.messages.map((msg) => (
              <motion.div
                key={msg.id}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.14, ease: EASE_OUT_EXPO }}
                className="flex items-baseline justify-between gap-4 border-b border-[rgba(20,20,19,0.05)] pb-2.5 text-xs"
              >
                <div>
                  <span className="font-mono font-semibold text-[#1E3A8A]">{msg.rollNo}</span>
                  <span className="mx-1.5 text-[#8A847C]">·</span>
                  <span className="text-[#141413]">{msg.text}</span>
                </div>
                <span className="font-mono text-[11px] text-[#8A847C] tabular-nums shrink-0">
                  {new Date(msg.createdAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: false,
                  })}
                </span>
              </motion.div>
            ))
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSendMsg(msgText);
          }}
          className="mt-4 flex gap-2.5"
        >
          <input
            type="text"
            maxLength={140}
            placeholder="Gate or pickup update (max 140 chars)..."
            value={msgText}
            onChange={(e) => setMsgText(e.target.value)}
            className="gold-input flex-1 border border-[rgba(20,20,19,0.16)] bg-white px-3.5 py-2.5 text-xs text-[#141413] placeholder:text-[#8A847C]"
          />
          <button
            type="submit"
            disabled={busy || !msgText.trim()}
            className="gold-btn bg-[#141413] px-5 py-2.5 text-xs font-semibold text-[#FAF9F6] hover:bg-[#EA580C] disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            Send
          </button>
        </form>
      </div>

      {renderCompletedSection()}
    </div>
  );
}
