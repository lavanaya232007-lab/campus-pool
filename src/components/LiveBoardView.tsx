import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { motion } from 'motion/react';
import {
  COLLEGE_LOCATIONS,
  HOSTEL_LOCATIONS,
  VEHICLE_SPECS,
  getLocationLabel,
  getLocationZone,
  getRouteZoneSummary,
  type FreeNowEntry,
  type RidePod,
  type StudentRatingSummary,
  type StudentSession,
} from '../types.ts';

interface LiveBoardViewProps {
  modeFilter: 'ALL' | 'SLOT_ONLY';
  pods: RidePod[];
  freeNowQueue: FreeNowEntry[];
  student: StudentSession | null;
  loading: boolean;
  nowMs: number;
  onRequireAuth: (pendingAction?: () => Promise<void>) => void;
  onJoinPod: (podId: string) => Promise<void>;
  onBundleStudent: (entryId: string) => Promise<void>;
  onOpenActivePod: () => void;
  onSwitchDispatchMode: (mode: 'NOW' | 'SLOT') => void;
}

type SortBy = 'PICKUP_DROP' | 'TIME';

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

function matchesLocationFilter(locationId: string, filterValue: string): boolean {
  if (filterValue === 'ALL') return true;
  if (filterValue === 'ZONE:CAMPUS') return getLocationZone(locationId) === 'CAMPUS';
  if (filterValue === 'ZONE:HOSTEL') return getLocationZone(locationId) === 'HOSTEL';
  return locationId === filterValue;
}

function formatRemainingMinutes(expiresAt: number, now: number): string {
  const mins = Math.max(1, Math.ceil((expiresAt - now) / 60000));
  return `${mins}m left`;
}

function formatTrustScore(summary?: StudentRatingSummary): string {
  if (!summary || summary.count === 0) return 'New';
  return `${summary.average.toFixed(1)}/5 (${summary.count})`;
}

export function LiveBoardView({
  modeFilter,
  pods,
  freeNowQueue,
  student,
  loading,
  nowMs,
  onRequireAuth,
  onJoinPod,
  onBundleStudent,
  onOpenActivePod,
  onSwitchDispatchMode,
}: LiveBoardViewProps) {
  const [pickupFilter, setPickupFilter] = useState<string>('ALL');
  const [dropFilter, setDropFilter] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<SortBy>('PICKUP_DROP');
  const [statusFilter, setStatusFilter] = useState<'OPEN_ONLY' | 'ALL'>('OPEN_ONLY');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [visiblePodsLimit, setVisiblePodsLimit] = useState(25);
  const [visibleQueueLimit, setVisibleQueueLimit] = useState(25);

  useEffect(() => {
    setVisiblePodsLimit(25);
    setVisibleQueueLimit(25);
  }, [modeFilter, pickupFilter, dropFilter, sortBy, statusFilter, searchQuery]);

  const filteredPods = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = pods.filter((pod) => {
      if (pod.status === 'CANCELLED' || pod.status === 'COMPLETED') return false;
      if (modeFilter === 'SLOT_ONLY' && pod.mode !== 'SLOT') return false;
      if (!matchesLocationFilter(pod.pickupPoint, pickupFilter)) return false;
      if (!matchesLocationFilter(pod.dropPoint, dropFilter)) return false;
      if (statusFilter === 'OPEN_ONLY' && pod.status !== 'OPEN') return false;
      if (q) {
        const hay = [
          pod.code,
          pod.slotTime,
          getLocationLabel(pod.pickupPoint),
          getLocationLabel(pod.dropPoint),
          VEHICLE_SPECS[pod.vehicleType].label,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === 'PICKUP_DROP') {
      list.sort((a, b) => {
        const pCmp = getLocationLabel(a.pickupPoint).localeCompare(getLocationLabel(b.pickupPoint));
        if (pCmp !== 0) return pCmp;
        const dCmp = getLocationLabel(a.dropPoint).localeCompare(getLocationLabel(b.dropPoint));
        if (dCmp !== 0) return dCmp;
        return a.slotTimestamp - b.slotTimestamp;
      });
    }
    return list;
  }, [pods, modeFilter, pickupFilter, dropFilter, sortBy, statusFilter, searchQuery]);

  const filteredQueue = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = freeNowQueue.filter((entry) => {
      if (!matchesLocationFilter(entry.pickupPoint, pickupFilter)) return false;
      if (!matchesLocationFilter(entry.dropPoint, dropFilter)) return false;
      if (q) {
        const hay = [
          entry.rollNo,
          entry.displayName,
          getLocationLabel(entry.pickupPoint),
          getLocationLabel(entry.dropPoint),
          entry.note,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === 'PICKUP_DROP') {
      list.sort((a, b) => {
        const pCmp = getLocationLabel(a.pickupPoint).localeCompare(getLocationLabel(b.pickupPoint));
        if (pCmp !== 0) return pCmp;
        const dCmp = getLocationLabel(a.dropPoint).localeCompare(getLocationLabel(b.dropPoint));
        if (dCmp !== 0) return dCmp;
        return b.createdAt - a.createdAt;
      });
    }
    return list;
  }, [freeNowQueue, pickupFilter, dropFilter, sortBy, searchQuery]);

  const hasCustomFilter = pickupFilter !== 'ALL' || dropFilter !== 'ALL' || searchQuery.trim() !== '';

  const handleJoin = async (podId: string) => {
    const execute = async () => {
      setBusyId(podId);
      try {
        await onJoinPod(podId);
      } finally {
        setBusyId(null);
      }
    };

    if (!student) {
      onRequireAuth(execute);
      return;
    }
    await execute();
  };

  const handleBundle = async (entryId: string) => {
    const execute = async () => {
      setBusyId(entryId);
      try {
        await onBundleStudent(entryId);
      } finally {
        setBusyId(null);
      }
    };

    if (!student) {
      onRequireAuth(execute);
      return;
    }
    await execute();
  };

  return (
    <div className="space-y-7">
      {/* Unified Pickup / Drop Filter & Sort Bar */}
      <div
        className="gold-card enter-up space-y-3 px-5 py-4"
        style={{ '--stagger': '90ms' } as CSSProperties}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
          <div>
            <label htmlFor="boardPickupFilter" className="eyebrow block">
              Pickup Location
            </label>
            <select
              id="boardPickupFilter"
              value={pickupFilter}
              onChange={(e) => setPickupFilter(e.target.value)}
              className="gold-input mt-1.5 w-full border border-[rgba(20,20,19,0.16)] bg-[#FAF9F6] px-3 py-2 text-xs font-medium text-[#141413]"
            >
              <option value="ALL">All Pickup Locations</option>
              <optgroup label="College">
                <option value="ZONE:CAMPUS">All College Locations</option>
                {COLLEGE_LOCATIONS.map((loc) => (
                  <option key={`fp-${loc.id}`} value={loc.id}>
                    {loc.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Hostel">
                <option value="ZONE:HOSTEL">All Hostel Locations</option>
                {HOSTEL_LOCATIONS.map((loc) => (
                  <option key={`fp-${loc.id}`} value={loc.id}>
                    {loc.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>

          <button
            type="button"
            disabled={pickupFilter === 'ALL' && dropFilter === 'ALL'}
            onClick={() => {
              setPickupFilter(dropFilter);
              setDropFilter(pickupFilter);
            }}
            title="Swap pickup and drop filters"
            aria-label="Swap pickup and drop filters"
            className="gold-btn inline-flex items-center justify-center gap-1.5 border border-[rgba(20,20,19,0.16)] bg-white px-3 py-2 text-xs font-semibold text-[#141413] hover:border-[#141413] hover:bg-[#F4F1EA] disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <svg
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-3.5 w-3.5 text-[#EA580C]"
              aria-hidden="true"
            >
              <path d="M2.5 5h11M13.5 5 11 2.5M13.5 5 11 7.5" />
              <path d="M13.5 11h-11M2.5 11 5 8.5M2.5 11 5 13.5" />
            </svg>
            <span>Swap</span>
          </button>

          <div>
            <label htmlFor="boardDropFilter" className="eyebrow block">
              Drop Location
            </label>
            <select
              id="boardDropFilter"
              value={dropFilter}
              onChange={(e) => setDropFilter(e.target.value)}
              className="gold-input mt-1.5 w-full border border-[rgba(20,20,19,0.16)] bg-[#FAF9F6] px-3 py-2 text-xs font-medium text-[#141413]"
            >
              <option value="ALL">All Drop Locations</option>
              <optgroup label="College">
                <option value="ZONE:CAMPUS">All College Locations</option>
                {COLLEGE_LOCATIONS.map((loc) => (
                  <option key={`fd-${loc.id}`} value={loc.id}>
                    {loc.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Hostel">
                <option value="ZONE:HOSTEL">All Hostel Locations</option>
                {HOSTEL_LOCATIONS.map((loc) => (
                  <option key={`fd-${loc.id}`} value={loc.id}>
                    {loc.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[rgba(20,20,19,0.08)] pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-[10px] border border-[rgba(20,20,19,0.085)] bg-[#F4F1EA] p-1">
              <button
                type="button"
                onClick={() => setSortBy('PICKUP_DROP')}
                className={`gold-btn px-3 py-1 text-xs font-semibold whitespace-nowrap shrink-0 ${
                  sortBy === 'PICKUP_DROP'
                    ? 'bg-[#1E3A8A] text-white shadow-xs'
                    : 'text-[#57534E] hover:bg-white/75 hover:text-[#141413]'
                }`}
              >
                Sort: Pickup → Drop
              </button>
              <button
                type="button"
                onClick={() => setSortBy('TIME')}
                className={`gold-btn px-3 py-1 text-xs font-semibold whitespace-nowrap shrink-0 ${
                  sortBy === 'TIME'
                    ? 'bg-[#141413] text-[#FAF9F6] shadow-xs'
                    : 'text-[#57534E] hover:bg-white/75 hover:text-[#141413]'
                }`}
              >
                Sort: Departure
              </button>
            </div>

            <div className="flex items-center gap-1 rounded-[10px] border border-[rgba(20,20,19,0.085)] bg-[#F4F1EA] p-1">
              <button
                type="button"
                onClick={() => setStatusFilter('OPEN_ONLY')}
                className={`gold-btn px-3 py-1 text-xs font-semibold whitespace-nowrap shrink-0 ${
                  statusFilter === 'OPEN_ONLY'
                    ? 'bg-[#141413] text-[#FAF9F6] shadow-xs'
                    : 'text-[#57534E] hover:bg-white/75 hover:text-[#141413]'
                }`}
              >
                Open Seats
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('ALL')}
                className={`gold-btn px-3 py-1 text-xs font-semibold whitespace-nowrap shrink-0 ${
                  statusFilter === 'ALL'
                    ? 'bg-[#141413] text-[#FAF9F6] shadow-xs'
                    : 'text-[#57534E] hover:bg-white/75 hover:text-[#141413]'
                }`}
              >
                All Active
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {hasCustomFilter && (
              <button
                type="button"
                onClick={() => {
                  setPickupFilter('ALL');
                  setDropFilter('ALL');
                  setSearchQuery('');
                }}
                className="gold-btn border border-[rgba(20,20,19,0.16)] bg-white px-3 py-1.5 text-xs font-semibold text-[#57534E] hover:border-[#141413] hover:text-[#141413] whitespace-nowrap"
              >
                Reset
              </button>
            )}
            <input
              type="search"
              placeholder="Search gate, code, time..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="gold-input w-48 border border-[rgba(20,20,19,0.16)] bg-[#FAF9F6] px-3.5 py-2 text-xs text-[#141413] placeholder:text-[#8A847C]"
            />
          </div>
        </div>
      </div>

      {/* Ride Pods Table */}
      <section
        className="gold-card enter-up overflow-hidden"
        style={{ '--stagger': '140ms' } as CSSProperties}
      >
        <div className="flex items-center justify-between border-b border-[rgba(20,20,19,0.085)] bg-[#F4F1EA]/70 px-6 py-4">
          <h2 className="font-display text-sm font-bold tracking-tight text-[#141413]">
            {modeFilter === 'SLOT_ONLY' ? 'Scheduled Time-Slot Pods' : 'Active Ride Pods (3–4 Seats)'}
          </h2>
          <span className="font-mono text-xs font-semibold text-[#1E3A8A] tabular-nums">
            {filteredPods.length} {filteredPods.length === 1 ? 'pod' : 'pods'}
          </span>
        </div>

        {!student ? (
          <div className="px-6 py-12 text-center">
            <div className="font-display text-base font-bold text-[#141413]">
              Verify your Student ID to view live dispatch pods
            </div>
            <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-[#57534E]">
              Sign in with Google and link your Roll Number to load active Rapido Auto and cab pods
              and join seats in real time.
            </p>
            <button
              type="button"
              onClick={() => onRequireAuth()}
              className="gold-btn mt-5 bg-[#1E3A8A] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#172554] whitespace-nowrap"
            >
              Verify Student ID
            </button>
          </div>
        ) : loading ? (
          <div className="divide-y divide-[rgba(20,20,19,0.06)] px-6">
            {[0, 1, 2].map((n) => (
              <div key={n} className="flex items-center justify-between py-5">
                <div className="h-4 w-52 rounded-full bg-[#F4F1EA]" />
                <div className="h-4 w-24 rounded-full bg-[#F4F1EA]" />
              </div>
            ))}
          </div>
        ) : filteredPods.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <div className="font-display text-base font-bold text-[#141413]">
              {modeFilter === 'SLOT_ONLY'
                ? 'No scheduled time-slot pods match your filter'
                : 'No active ride pods match your filter'}
            </div>
            <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-[#57534E]">
              {modeFilter === 'SLOT_ONLY'
                ? 'Enter the exact time slot you will be free in Dispatch Control to open a 3-seat Rapido Auto or 4-seat Cab pod.'
                : 'Use Dispatch Control on the left to mark Free Now or schedule a departure time slot.'}
            </p>
            <button
              type="button"
              onClick={() => onSwitchDispatchMode(modeFilter === 'SLOT_ONLY' ? 'SLOT' : 'NOW')}
              className={`gold-btn mt-5 px-5 py-2.5 text-xs font-semibold text-white whitespace-nowrap ${
                modeFilter === 'SLOT_ONLY'
                  ? 'bg-[#1E3A8A] hover:bg-[#172554]'
                  : 'bg-[#EA580C] hover:bg-[#C2410C]'
              }`}
            >
              {modeFilter === 'SLOT_ONLY' ? 'Schedule Time Slot' : 'Open First Pod'}
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="gold-table text-left text-xs">
              <thead>
                <tr>
                  <th className="py-3.5 pl-6 pr-4">Pod / Time</th>
                  <th className="px-4 py-3.5">Route</th>
                  <th className="px-4 py-3.5">Vehicle</th>
                  <th className="px-4 py-3.5">Seats</th>
                  <th className="px-4 py-3.5 text-right">Split</th>
                  <th className="py-3.5 pl-4 pr-6 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredPods.slice(0, visiblePodsLimit).map((pod) => {
                  const isMember =
                    student !== null && pod.members.some((m) => m.studentId === student.studentId);
                  const split = Math.ceil(pod.estimatedFare / pod.capacity);
                  const currentSplit = Math.ceil(
                    pod.estimatedFare / Math.max(pod.members.length, 1)
                  );
                  const seatsLeft = pod.capacity - pod.members.length;
                  const seatFillColor =
                    pod.status === 'BOOKED' || pod.status === 'READY_TO_BOOK'
                      ? 'border-[#047857] bg-[#047857]'
                      : pod.mode === 'NOW'
                        ? 'border-[#EA580C] bg-[#EA580C]'
                        : 'border-[#1E3A8A] bg-[#1E3A8A]';

                  return (
                    <motion.tr
                      key={pod.id}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
                    >
                      <td className="py-4 pl-6 pr-4 align-middle">
                        <div className="font-mono font-bold text-[#141413]">{pod.code}</div>
                        <div className="mt-0.5 font-mono text-[11px] tabular-nums">
                          {pod.mode === 'NOW' ? (
                            <span className="font-bold text-[#EA580C]">FREE NOW</span>
                          ) : (
                            <span className="font-semibold text-[#1E3A8A]">
                              {pod.slotDate} · {pod.slotTime}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-4 align-middle">
                        <div className="font-semibold text-[#141413]">
                          {getLocationLabel(pod.pickupPoint)} → {getLocationLabel(pod.dropPoint)}
                        </div>
                        <div className="mt-1 text-[11px] text-[#57534E]">
                          {(() => {
                            const zoneMeta = getRouteZoneSummary(pod.pickupPoint, pod.dropPoint);
                            return <span className={zoneMeta.toneClass}>{zoneMeta.label}</span>;
                          })()}{' '}
                          · Host {pod.members[0]?.rollNo ?? 'N/A'} ·{' '}
                          <span className="font-mono font-semibold text-amber-700 tabular-nums">
                            {formatTrustScore(pod.members[0]?.ratingSummary)}
                          </span>
                        </div>
                      </td>

                      <td className="px-4 py-4 align-middle whitespace-nowrap">
                        <div
                          className={`font-semibold ${
                            pod.vehicleType === 'RAPIDO_AUTO' ? 'text-amber-700' : 'text-[#1E3A8A]'
                          }`}
                        >
                          {VEHICLE_SPECS[pod.vehicleType].label}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-[#57534E]">
                          {pod.status === 'BOOKED' ? (
                            <span className="font-semibold text-[#047857]">BOOKED</span>
                          ) : pod.status === 'READY_TO_BOOK' ? (
                            <span className="font-semibold text-[#EA580C]">READY TO BOOK</span>
                          ) : (
                            `${seatsLeft} ${seatsLeft === 1 ? 'seat' : 'seats'} open`
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-4 align-middle whitespace-nowrap">
                        <div className="flex items-center gap-2.5">
                          <div className="flex gap-1" aria-hidden="true">
                            {Array.from({ length: pod.capacity }).map((_, i) => (
                              <span
                                key={i}
                                className={`h-2.5 w-2.5 rounded-[3px] border transition-colors duration-150 ${
                                  i < pod.members.length
                                    ? seatFillColor
                                    : 'border-[rgba(20,20,19,0.2)] bg-white'
                                }`}
                              />
                            ))}
                          </div>
                          <span className="font-mono font-semibold text-[#141413] tabular-nums">
                            {pod.members.length}/{pod.capacity}
                          </span>
                        </div>
                      </td>

                      <td className="px-4 py-4 text-right align-middle font-mono tabular-nums whitespace-nowrap">
                        <div className="font-bold text-[#047857]">₹{split}/pax</div>
                        <div className="mt-0.5 text-[11px] text-[#57534E]">
                          Now ₹{currentSplit}
                        </div>
                      </td>

                      <td className="py-4 pl-4 pr-6 text-right align-middle whitespace-nowrap">
                        {isMember ? (
                          <button
                            type="button"
                            onClick={onOpenActivePod}
                            className="gold-btn border border-[#141413] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#141413] hover:bg-[#141413] hover:text-[#FAF9F6] whitespace-nowrap"
                          >
                            Manage Pod
                          </button>
                        ) : pod.status === 'OPEN' && seatsLeft > 0 ? (
                          <button
                            type="button"
                            disabled={busyId === pod.id}
                            onClick={() => handleJoin(pod.id)}
                            className="gold-btn bg-[#1E3A8A] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#172554] disabled:opacity-50 whitespace-nowrap"
                          >
                            {busyId === pod.id ? 'Joining...' : 'Join Seat'}
                          </button>
                        ) : (
                          <span className="font-mono text-[11px] font-semibold text-[#8A847C]">
                            {pod.status}
                          </span>
                        )}
                      </td>
                    </motion.tr>
                  );
                })}
              </tbody>
            </table>
            {filteredPods.length > visiblePodsLimit && (
              <div className="flex items-center justify-between border-t border-[rgba(20,20,19,0.085)] bg-[#F4F1EA]/40 px-6 py-3">
                <span className="font-mono text-[11px] text-[#57534E] tabular-nums">
                  Showing {visiblePodsLimit} of {filteredPods.length} pods
                </span>
                <button
                  type="button"
                  onClick={() => setVisiblePodsLimit((n) => n + 25)}
                  className="gold-btn border border-[rgba(20,20,19,0.16)] bg-white px-4 py-1.5 text-xs font-semibold text-[#141413] hover:border-[#141413] whitespace-nowrap"
                >
                  Show 25 More
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Free Now Student Queue (shown on Live Board) */}
      {modeFilter === 'ALL' && (
        <section className="gold-card overflow-hidden" data-reveal>
          <div className="flex items-center justify-between border-b border-[rgba(20,20,19,0.085)] bg-[#F4F1EA]/70 px-6 py-4">
            <div>
              <h2 className="font-display text-sm font-bold tracking-tight text-[#141413]">
                Free Now Student Queue
              </h2>
            </div>
            <span className="font-mono text-xs font-semibold text-[#EA580C] tabular-nums">
              {filteredQueue.length} waiting
            </span>
          </div>

          {filteredQueue.length === 0 ? (
            <div className="px-6 py-10 text-center">
              <div className="font-display text-sm font-semibold text-[#141413]">
                No solo students waiting in the Free Now queue
              </div>
              <p className="mt-1.5 text-xs text-[#57534E]">
                Students who broadcast Free Now without an existing pod appear here for 1-click
                bundling.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="gold-table text-left text-xs">
                <thead>
                  <tr>
                    <th className="py-3.5 pl-6 pr-4">Student</th>
                    <th className="px-4 py-3.5">Route</th>
                    <th className="px-4 py-3.5">Vehicle Pref</th>
                    <th className="px-4 py-3.5">Window</th>
                    <th className="py-3.5 pl-4 pr-6 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredQueue.slice(0, visibleQueueLimit).map((entry) => {
                    const isSelf = student?.studentId === entry.studentId;
                    return (
                      <motion.tr
                        key={entry.id}
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
                      >
                        <td className="py-4 pl-6 pr-4 align-middle">
                          <div className="font-semibold text-[#141413]">
                            <span className="font-mono">{entry.rollNo}</span> · {entry.displayName}
                            <span className="mx-1.5 text-[#8A847C]">·</span>
                            <span className="font-mono font-semibold text-amber-700 tabular-nums">
                              {formatTrustScore(entry.ratingSummary)}
                            </span>
                          </div>
                          {entry.note && (
                            <div className="mt-0.5 text-[11px] text-[#57534E]">{entry.note}</div>
                          )}
                        </td>
                        <td className="px-4 py-4 align-middle font-medium text-[#141413]">
                          {getLocationLabel(entry.pickupPoint)} → {getLocationLabel(entry.dropPoint)}
                        </td>
                        <td className="px-4 py-4 align-middle font-mono text-[11px] text-[#57534E]">
                          {entry.vehiclePref === 'ANY'
                            ? 'Auto (3) / Cab (4)'
                            : VEHICLE_SPECS[entry.vehiclePref].label}
                        </td>
                        <td className="px-4 py-4 align-middle font-mono text-[11px] font-semibold text-[#EA580C] tabular-nums">
                          {formatRemainingMinutes(entry.expiresAt, nowMs)}
                        </td>
                        <td className="py-4 pl-4 pr-6 text-right align-middle whitespace-nowrap">
                          {isSelf ? (
                            <span className="font-mono text-[11px] font-semibold text-[#EA580C]">
                              YOU (ACTIVE)
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={busyId === entry.id}
                              onClick={() => handleBundle(entry.id)}
                              className="gold-btn border border-[#EA580C] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#C2410C] hover:bg-[#EA580C] hover:text-white disabled:opacity-50 whitespace-nowrap"
                            >
                              {busyId === entry.id ? 'Bundling...' : 'Form Pod'}
                            </button>
                          )}
                        </td>
                      </motion.tr>
                    );
                  })}
                </tbody>
              </table>
              {filteredQueue.length > visibleQueueLimit && (
                <div className="flex items-center justify-between border-t border-[rgba(20,20,19,0.085)] bg-[#F4F1EA]/40 px-6 py-3">
                  <span className="font-mono text-[11px] text-[#57534E] tabular-nums">
                    Showing {visibleQueueLimit} of {filteredQueue.length} waiting students
                  </span>
                  <button
                    type="button"
                    onClick={() => setVisibleQueueLimit((n) => n + 25)}
                    className="gold-btn border border-[rgba(20,20,19,0.16)] bg-white px-4 py-1.5 text-xs font-semibold text-[#141413] hover:border-[#141413] whitespace-nowrap"
                  >
                    Show 25 More
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
