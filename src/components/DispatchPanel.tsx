import { useEffect, useState, type CSSProperties } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ExternalLink, MapPin } from 'lucide-react';
import { useRouteEstimate } from '../hooks/useRouteEstimate.ts';
import {
  RAPIDO_BOOKING_URL,
  buildGoogleMapsDirectionsUrl,
  resolveVerifiedRouteFare,
} from '../lib/routePricing.ts';
import {
  COLLEGE_LOCATIONS,
  HOSTEL_LOCATIONS,
  VEHICLE_SPECS,
  deriveRouteDirection,
  getLocationLabel,
  getRouteZoneSummary,
  type Direction,
  type FreeNowEntry,
  type PodMode,
  type RidePod,
  type RouteFareSummary,
  type StudentSession,
  type VehicleType,
} from '../types.ts';

interface DispatchPanelProps {
  student: StudentSession | null;
  activeFreeNow: FreeNowEntry | null;
  routeFares: RouteFareSummary[];
  pods: RidePod[];
  mode: PodMode;
  nowMs: number;
  onModeChange: (mode: PodMode) => void;
  onRequireAuth: (pendingAction?: () => Promise<void>) => void;
  onSignOut: () => void;
  onMarkFreeNow: (input: {
    direction: Direction;
    pickupPoint: string;
    dropPoint: string;
    vehiclePref: VehicleType | 'ANY';
    note: string;
    autoMatch: boolean;
    estimatedFare?: number;
  }) => Promise<void>;
  onClearFreeNow: () => Promise<void>;
  onAutoMatchSlot: (input: {
    mode: PodMode;
    direction: Direction;
    pickupPoint: string;
    dropPoint: string;
    vehicleType: VehicleType;
    slotDate: string;
    slotTime: string;
    estimatedFare?: number;
  }) => Promise<void>;
  onCreateSlot: (input: {
    mode: PodMode;
    direction: Direction;
    pickupPoint: string;
    dropPoint: string;
    vehicleType: VehicleType;
    slotDate: string;
    slotTime: string;
    estimatedFare?: number;
  }) => Promise<void>;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

function getTodayISO(nowMs: number): string {
  const now = new Date(nowMs);
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function getTomorrowISO(nowMs: number): string {
  const dt = new Date(nowMs + 24 * 60 * 60 * 1000);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function addMinutesHHMM(nowMs: number, minutes: number): { date: string; time: string } {
  const dt = new Date(nowMs + minutes * 60 * 1000);
  const date = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  const time = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
  return { date, time };
}

interface LocationPortionPickerProps {
  idPrefix: string;
  title: string;
  oppositeLabel: string;
  selectedId: string;
  otherId: string;
  accentTone: 'pickup' | 'drop';
  swapTick: number;
  onSelect: (id: string) => void;
}

function SwapArrowsIcon({ className = 'h-3.5 w-3.5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M5 2.5v11M5 2.5 2.5 5M5 2.5 7.5 5" />
      <path d="M11 13.5v-11M11 13.5 8.5 11M11 13.5 13.5 11" />
    </svg>
  );
}

function LocationPortionPicker({
  idPrefix,
  title,
  oppositeLabel,
  selectedId,
  otherId,
  accentTone,
  swapTick,
  onSelect,
}: LocationPortionPickerProps) {
  const activeBg =
    accentTone === 'pickup'
      ? 'border-[#141413] bg-[#141413] text-[#FAF9F6] shadow-xs'
      : 'border-[#1E3A8A] bg-[#1E3A8A] text-white shadow-xs';

  const renderGrid = (locations: typeof COLLEGE_LOCATIONS, subLabel: string, toneColor: string) => (
    <div className="mt-2.5">
      <div className="flex items-center justify-between">
        <span className={`font-mono text-[10px] font-semibold tracking-wider uppercase ${toneColor}`}>
          {subLabel}
        </span>
      </div>
      <div
        className="mt-1.5 grid grid-cols-2 gap-1.5"
        role="group"
        aria-label={`${title} ${subLabel} locations`}
      >
        {locations.map((loc) => {
          const isSelected = selectedId === loc.id;
          const isOpposite = otherId === loc.id;
          return (
            <button
              key={`${idPrefix}-${loc.id}`}
              type="button"
              onClick={() => onSelect(loc.id)}
              title={
                isOpposite
                  ? `Currently set as ${oppositeLabel} — click to swap`
                  : loc.label
              }
              className={`flex items-center justify-between gap-1.5 rounded-[8px] border px-2.5 py-2 text-left text-[11px] font-semibold transition-all duration-150 ${
                isSelected
                  ? activeBg
                  : isOpposite
                    ? 'border-[rgba(234,88,12,0.32)] bg-orange-50/45 text-[#57534E] hover:border-[#EA580C] hover:text-[#141413]'
                    : 'border-[rgba(20,20,19,0.12)] bg-white text-[#141413] hover:border-[rgba(20,20,19,0.35)] hover:bg-[#FAF9F6]'
              }`}
            >
              <span className="truncate">{loc.label}</span>
              {isOpposite && (
                <SwapArrowsIcon className="h-3 w-3 shrink-0 text-[#EA580C]" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="pt-1">
      <div
        key={`${idPrefix}-${swapTick}`}
        className={`flex items-center justify-between gap-2 rounded-[6px] px-1 py-0.5 ${
          swapTick > 0 ? 'swap-flash' : ''
        }`}
      >
        <span className="eyebrow">{title}</span>
        <span
          className={`truncate font-mono text-xs font-bold ${
            accentTone === 'pickup' ? 'text-[#141413]' : 'text-[#1E3A8A]'
          }`}
        >
          {getLocationLabel(selectedId)}
        </span>
      </div>

      {/* Sub-portion 1: College */}
      {renderGrid(COLLEGE_LOCATIONS, 'College', 'text-[#1E3A8A]')}

      {/* Sub-portion 2: Hostel */}
      <div className="mt-3">{renderGrid(HOSTEL_LOCATIONS, 'Hostel', 'text-[#0F766E]')}</div>
    </div>
  );
}

export function DispatchPanel({
  student,
  activeFreeNow,
  routeFares,
  pods,
  mode,
  nowMs,
  onModeChange,
  onRequireAuth,
  onSignOut,
  onMarkFreeNow,
  onClearFreeNow,
  onAutoMatchSlot,
  onCreateSlot,
}: DispatchPanelProps) {
  const [pickupPoint, setPickupPoint] = useState('MPSTEP_MAINGATE');
  const [dropPoint, setDropPoint] = useState('HOSTEL_H1');
  const [swapTick, setSwapTick] = useState(0);
  const [vehicleType, setVehicleType] = useState<VehicleType>('RAPIDO_AUTO');
  const [allowAnyVehicle, setAllowAnyVehicle] = useState(true);
  const [note, setNote] = useState('');
  const [slotDate, setSlotDate] = useState(() => addMinutesHHMM(nowMs, 30).date);
  const [slotTime, setSlotTime] = useState(() => addMinutesHHMM(nowMs, 30).time);
  const [estimatedFare, setEstimatedFare] = useState<number>(VEHICLE_SPECS.RAPIDO_AUTO.defaultFare);
  const [hasCustomFare, setHasCustomFare] = useState(false);
  const [busy, setBusy] = useState(false);

  const { estimate: routeEstimate, loading: routeLoading } = useRouteEstimate(
    pickupPoint,
    dropPoint
  );

  const direction = deriveRouteDirection(pickupPoint, dropPoint);
  const routeSummary = getRouteZoneSummary(pickupPoint, dropPoint);
  const sameLocation = pickupPoint === dropPoint;

  const autoVerified = resolveVerifiedRouteFare(
    routeFares,
    pods,
    pickupPoint,
    dropPoint,
    'RAPIDO_AUTO'
  );
  const cabVerified = resolveVerifiedRouteFare(
    routeFares,
    pods,
    pickupPoint,
    dropPoint,
    'MINI_CAB'
  );

  const recommendedFareForVehicle = (vt: VehicleType): number => {
    const verified = vt === 'RAPIDO_AUTO' ? autoVerified : cabVerified;
    if (verified) return verified.avgFare;
    if (routeEstimate?.ok && routeEstimate.fares) {
      return vt === 'RAPIDO_AUTO' ? routeEstimate.fares.autoFare : routeEstimate.fares.cabFare;
    }
    return VEHICLE_SPECS[vt].defaultFare;
  };

  const selectedVerified = vehicleType === 'RAPIDO_AUTO' ? autoVerified : cabVerified;
  const recommendedFare = recommendedFareForVehicle(vehicleType);
  const mapsDirectionsUrl = buildGoogleMapsDirectionsUrl(
    pickupPoint,
    dropPoint,
    routeEstimate?.originPlace?.placeId,
    routeEstimate?.destinationPlace?.placeId
  );

  const handleSelectPickup = (nextPickup: string) => {
    if (nextPickup === dropPoint) {
      setDropPoint(pickupPoint);
      setSwapTick((n) => n + 1);
    }
    setPickupPoint(nextPickup);
    setHasCustomFare(false);
  };

  const handleSelectDrop = (nextDrop: string) => {
    if (nextDrop === pickupPoint) {
      setPickupPoint(dropPoint);
      setSwapTick((n) => n + 1);
    }
    setDropPoint(nextDrop);
    setHasCustomFare(false);
  };

  const handleSwapLocations = () => {
    setPickupPoint(dropPoint);
    setDropPoint(pickupPoint);
    setSwapTick((n) => n + 1);
    setHasCustomFare(false);
  };

  useEffect(() => {
    if (!hasCustomFare) {
      setEstimatedFare(recommendedFare);
    }
  }, [recommendedFare, hasCustomFare]);

  const perPersonSplit = Math.ceil(estimatedFare / VEHICLE_SPECS[vehicleType].capacity);

  const handleAction = async (fn: () => Promise<void>) => {
    if (sameLocation) return;
    const execute = async () => {
      setBusy(true);
      try {
        await fn();
      } finally {
        setBusy(false);
      }
    };

    if (!student) {
      onRequireAuth(execute);
      return;
    }
    await execute();
  };

  return (
    <aside
      className="gold-card enter-up overflow-hidden"
      style={{ '--stagger': '60ms' } as CSSProperties}
    >
      <div className="flex items-center justify-between bg-[#141413] px-6 py-4 text-[#FAF9F6]">
        <h2 className="font-display text-sm font-bold tracking-tight text-[#FAF9F6]">
          Dispatch Control
        </h2>
        <span className="font-mono text-xs font-semibold text-amber-400 tabular-nums">
          {VEHICLE_SPECS[vehicleType].capacity}-Seat Target
        </span>
      </div>

      <div className="p-6">
        {/* Mode Switch */}
        <div className="grid grid-cols-2 gap-1 rounded-[10px] border border-[rgba(20,20,19,0.085)] bg-[#F4F1EA] p-1">
          <button
            type="button"
            onClick={() => onModeChange('NOW')}
            className={`gold-btn px-3 py-2 text-xs font-semibold whitespace-nowrap shrink-0 ${
              mode === 'NOW'
                ? 'bg-[#EA580C] text-white shadow-xs'
                : 'text-[#57534E] hover:bg-white/80 hover:text-[#141413]'
            }`}
          >
            Free Now
          </button>
          <button
            type="button"
            onClick={() => onModeChange('SLOT')}
            className={`gold-btn px-3 py-2 text-xs font-semibold whitespace-nowrap shrink-0 ${
              mode === 'SLOT'
                ? 'bg-[#1E3A8A] text-white shadow-xs'
                : 'text-[#57534E] hover:bg-white/80 hover:text-[#141413]'
            }`}
          >
            Time Slot
          </button>
        </div>

        {/* Live Route Preview & Unified Pickup / Drop Location Sections */}
        <div className="mt-5 border-t border-[rgba(20,20,19,0.085)] pt-4 space-y-4">
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="min-w-0 truncate font-semibold text-[#141413]">
              {getLocationLabel(pickupPoint)}
              <span className="mx-1.5 text-[#8A847C]">→</span>
              <span className="text-[#1E3A8A]">{getLocationLabel(dropPoint)}</span>
            </div>
            <span className={`font-mono text-[11px] whitespace-nowrap shrink-0 ${routeSummary.toneClass}`}>
              {routeSummary.label}
            </span>
          </div>

          <LocationPortionPicker
            idPrefix="pickup"
            title="Pickup Location"
            oppositeLabel="Drop"
            selectedId={pickupPoint}
            otherId={dropPoint}
            accentTone="pickup"
            swapTick={swapTick}
            onSelect={handleSelectPickup}
          />

          {/* Clear Swap Bridge */}
          <div className="flex items-center justify-between gap-3 border-y border-[rgba(20,20,19,0.085)] py-2.5">
            <span className="text-[11px] font-medium text-[#57534E]">
              Reverse pickup &amp; drop
            </span>
            <button
              type="button"
              onClick={handleSwapLocations}
              aria-label="Swap pickup and drop locations"
              className="gold-btn inline-flex items-center gap-1.5 border border-[rgba(20,20,19,0.18)] bg-white px-3 py-1.5 text-xs font-semibold text-[#141413] hover:border-[#141413] hover:bg-[#F4F1EA] whitespace-nowrap shrink-0"
            >
              <SwapArrowsIcon
                className={`h-3.5 w-3.5 text-[#EA580C] transition-transform duration-200 ${
                  swapTick % 2 === 1 ? 'rotate-180' : ''
                }`}
              />
              <span>Swap Route</span>
            </button>
          </div>

          <LocationPortionPicker
            idPrefix="drop"
            title="Drop Location"
            oppositeLabel="Pickup"
            selectedId={dropPoint}
            otherId={pickupPoint}
            accentTone="drop"
            swapTick={swapTick}
            onSelect={handleSelectDrop}
          />
        </div>

        {/* Vehicle / Group Capacity + Live Maps & Student Fare Reference */}
        <div className="mt-5 border-t border-[rgba(20,20,19,0.085)] pt-4">
          {/* Route Telemetry & Quick Rapido Check */}
          <div className="mb-4 space-y-2 border-b border-[rgba(20,20,19,0.085)] pb-4 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="eyebrow flex items-center gap-1">
                <MapPin className="h-3 w-3 text-[#EA580C]" />
                <span>Route Intelligence</span>
              </span>
              <div className="flex items-center gap-2.5">
                <a
                  href={mapsDirectionsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[#1E3A8A] hover:underline"
                >
                  <span>Maps</span>
                  <ExternalLink className="h-2.5 w-2.5" />
                </a>
                <a
                  href={RAPIDO_BOOKING_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[#C2410C] hover:underline"
                >
                  <span>Open Rapido</span>
                  <ExternalLink className="h-2.5 w-2.5" />
                </a>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums">
              {routeLoading ? (
                <span className="text-[#8A847C]">Checking Maps distance &amp; traffic...</span>
              ) : routeEstimate?.ok && routeEstimate.distanceKm && routeEstimate.fares ? (
                <>
                  <span className="font-semibold text-[#141413]">
                    {routeEstimate.distanceKm} km · ~{routeEstimate.durationMinutes} min
                  </span>
                  <span className="text-[#57534E]">
                    Est. ₹
                    {vehicleType === 'RAPIDO_AUTO'
                      ? `${routeEstimate.fares.autoRange[0]}–${routeEstimate.fares.autoRange[1]}`
                      : `${routeEstimate.fares.cabRange[0]}–${routeEstimate.fares.cabRange[1]}`}
                  </span>
                </>
              ) : (
                <span className="text-[#8A847C]">
                  Check live fare in Rapido or view Maps route above
                </span>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
              {selectedVerified ? (
                <>
                  <span className="font-semibold text-[#047857]">
                    Verified: ₹{selectedVerified.avgFare} avg · ₹{selectedVerified.lastFare} last
                  </span>
                  <span className="text-[#57534E]">
                    {selectedVerified.sampleCount}{' '}
                    {selectedVerified.sampleCount === 1 ? 'ride' : 'rides'}
                  </span>
                </>
              ) : (
                <span className="text-[#8A847C]">
                  No confirmed bookings logged for this route yet
                </span>
              )}
            </div>
          </div>

          <span className="eyebrow block">Vehicle &amp; Group Size</span>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {(['RAPIDO_AUTO', 'MINI_CAB'] as VehicleType[]).map((vt) => {
              const spec = VEHICLE_SPECS[vt];
              const vtFare = recommendedFareForVehicle(vt);
              const active = vehicleType === vt;
              const activeClasses =
                vt === 'RAPIDO_AUTO'
                  ? 'border-amber-500 bg-amber-400 text-[#141413] shadow-xs'
                  : 'border-[#1E3A8A] bg-[#1E3A8A] text-white shadow-xs';
              const subClasses =
                vt === 'RAPIDO_AUTO'
                  ? active
                    ? 'text-[#262523]'
                    : 'text-[#8A847C]'
                  : active
                    ? 'text-blue-100'
                    : 'text-[#8A847C]';
              return (
                <button
                  key={vt}
                  type="button"
                  onClick={() => {
                    setVehicleType(vt);
                    setHasCustomFare(false);
                  }}
                  className={`rounded-[12px] border px-3.5 py-2.5 text-left transition-all duration-300 ease-out hover:-translate-y-0.5 ${
                    active
                      ? activeClasses
                      : 'border-[rgba(20,20,19,0.14)] bg-[#F4F1EA]/70 text-[#141413] hover:border-[rgba(20,20,19,0.3)] hover:bg-white'
                  }`}
                >
                  <div className="font-display text-xs font-bold whitespace-nowrap">{spec.label}</div>
                  <div className={`mt-0.5 font-mono text-[11px] tabular-nums ${subClasses}`}>
                    {spec.capacity} seats · ~₹{vtFare}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <AnimatePresence mode="wait" initial={false}>
          {mode === 'NOW' ? (
            <motion.div
              key="mode-now"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.14, ease: EASE_OUT_EXPO }}
              className="mt-5 space-y-3.5 border-t border-[rgba(20,20,19,0.085)] pt-5"
            >
              <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-[#57534E]">
                <input
                  type="checkbox"
                  checked={allowAnyVehicle}
                  onChange={(e) => setAllowAnyVehicle(e.target.checked)}
                  className="h-4 w-4 accent-[#EA580C]"
                />
                <span>Match either Rapido Auto (3) or Cab (4)</span>
              </label>

              <div>
                <label htmlFor="freeNote" className="eyebrow block">
                  Gate Note (Optional)
                </label>
                <input
                  id="freeNote"
                  type="text"
                  maxLength={60}
                  placeholder={`Ready outside ${getLocationLabel(pickupPoint)}`}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  className="gold-input mt-1.5 w-full border border-[rgba(20,20,19,0.16)] bg-white px-3.5 py-2.5 text-xs text-[#141413] placeholder:text-[#8A847C]"
                />
              </div>

              <div className="space-y-2.5 pt-1">
                <button
                  type="button"
                  disabled={busy || sameLocation}
                  onClick={() =>
                    handleAction(() =>
                      onMarkFreeNow({
                        direction,
                        pickupPoint,
                        dropPoint,
                        vehiclePref: allowAnyVehicle ? 'ANY' : vehicleType,
                        note: note.trim(),
                        autoMatch: true,
                        estimatedFare: recommendedFare,
                      })
                    )
                  }
                  className="gold-btn w-full bg-[#EA580C] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#C2410C] disabled:opacity-50 whitespace-nowrap"
                >
                  {busy ? 'Matching...' : 'Free Now & Auto-Match Pod'}
                </button>

                <button
                  type="button"
                  disabled={busy || sameLocation}
                  onClick={() =>
                    handleAction(() =>
                      onMarkFreeNow({
                        direction,
                        pickupPoint,
                        dropPoint,
                        vehiclePref: allowAnyVehicle ? 'ANY' : vehicleType,
                        note: note.trim(),
                        autoMatch: false,
                      })
                    )
                  }
                  className="gold-btn w-full border border-[#EA580C]/40 bg-orange-50/75 px-4 py-2 text-xs font-semibold text-[#C2410C] hover:bg-orange-100/80 disabled:opacity-50 whitespace-nowrap"
                >
                  Broadcast Free Now Only (30m)
                </button>

                {activeFreeNow && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleAction(onClearFreeNow)}
                    className="gold-btn w-full border border-[rgba(20,20,19,0.16)] bg-white px-4 py-2 text-xs font-medium text-[#57534E] hover:border-[#141413] hover:text-[#141413] whitespace-nowrap"
                  >
                    Clear Active Free Now Status
                  </button>
                )}
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="mode-slot"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.14, ease: EASE_OUT_EXPO }}
              className="mt-5 space-y-3.5 border-t border-[rgba(20,20,19,0.085)] pt-5"
            >
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="slotDate" className="eyebrow block">
                    Date
                  </label>
                  <select
                    id="slotDate"
                    value={slotDate}
                    onChange={(e) => setSlotDate(e.target.value)}
                    className="gold-input mt-1.5 w-full border border-[rgba(20,20,19,0.16)] bg-white px-3 py-2.5 font-mono text-xs text-[#141413]"
                  >
                    <option value={getTodayISO(nowMs)}>Today</option>
                    <option value={getTomorrowISO(nowMs)}>Tomorrow</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="slotTime" className="eyebrow block">
                    Free Time (24h)
                  </label>
                  <input
                    id="slotTime"
                    type="time"
                    value={slotTime}
                    onChange={(e) => setSlotTime(e.target.value)}
                    className="gold-input mt-1.5 w-full border border-[rgba(20,20,19,0.16)] bg-white px-3 py-2.5 font-mono text-xs text-[#141413]"
                  />
                </div>
              </div>

              {/* Quick Time Presets */}
              <div className="grid grid-cols-4 gap-1.5">
                {[
                  { label: '+15m', get: () => addMinutesHHMM(nowMs, 15) },
                  { label: '+30m', get: () => addMinutesHHMM(nowMs, 30) },
                  { label: '+60m', get: () => addMinutesHHMM(nowMs, 60) },
                  { label: '+2h', get: () => addMinutesHHMM(nowMs, 120) },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      const next = preset.get();
                      setSlotDate(next.date);
                      setSlotTime(next.time);
                    }}
                    className="gold-btn border border-[rgba(20,20,19,0.14)] bg-[#F4F1EA] py-1.5 font-mono text-[11px] font-semibold text-[#141413] hover:border-[#1E3A8A] hover:bg-blue-50 hover:text-[#1E3A8A]"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label htmlFor="estFare" className="eyebrow">
                    Est. Total Fare (₹)
                  </label>
                  <span className="font-mono text-xs font-bold text-[#047857] tabular-nums">
                    ₹{perPersonSplit} / rider
                  </span>
                </div>
                <input
                  id="estFare"
                  type="number"
                  min={30}
                  max={1500}
                  step={5}
                  value={estimatedFare}
                  onChange={(e) => {
                    setHasCustomFare(true);
                    setEstimatedFare(Number(e.target.value) || 120);
                  }}
                  className="gold-input mt-1.5 w-full border border-[rgba(20,20,19,0.16)] bg-white px-3.5 py-2.5 font-mono text-xs text-[#141413]"
                />
              </div>

              <div className="space-y-2.5 pt-1">
                <button
                  type="button"
                  disabled={busy || sameLocation}
                  onClick={() =>
                    handleAction(() =>
                      onAutoMatchSlot({
                        mode: 'SLOT',
                        direction,
                        pickupPoint,
                        dropPoint,
                        vehicleType,
                        slotDate,
                        slotTime,
                        estimatedFare,
                      })
                    )
                  }
                  className="gold-btn w-full bg-[#1E3A8A] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#172554] disabled:opacity-50 whitespace-nowrap"
                >
                  {busy ? 'Matching...' : 'Match or Open Slot Pod'}
                </button>

                <button
                  type="button"
                  disabled={busy || sameLocation}
                  onClick={() =>
                    handleAction(() =>
                      onCreateSlot({
                        mode: 'SLOT',
                        direction,
                        pickupPoint,
                        dropPoint,
                        vehicleType,
                        slotDate,
                        slotTime,
                        estimatedFare,
                      })
                    )
                  }
                  className="gold-btn w-full border border-[#1E3A8A]/35 bg-blue-50/75 px-4 py-2 text-xs font-semibold text-[#1E3A8A] hover:bg-blue-100/80 whitespace-nowrap"
                >
                  Create Dedicated Pod
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Session Footer inside Dispatch Rail */}
        <div className="mt-6 border-t border-[rgba(20,20,19,0.085)] pt-5">
          {student ? (
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate font-mono text-xs font-semibold text-[#141413]">
                  {student.rollNo} · {student.displayName}
                </div>
                <div className="mt-0.5 truncate text-[11px] text-[#57534E]">
                  {student.email}
                  {student.ratingSummary && student.ratingSummary.count > 0 && (
                    <span className="font-mono font-semibold text-amber-700 tabular-nums">
                      {' '}
                      · {student.ratingSummary.average.toFixed(1)}/5 ({student.ratingSummary.count})
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={onSignOut}
                className="gold-btn border border-[rgba(20,20,19,0.16)] bg-[#F4F1EA] px-3 py-1.5 text-[11px] font-semibold text-[#141413] hover:border-[#141413] hover:bg-white whitespace-nowrap shrink-0"
              >
                Sign Out
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onRequireAuth()}
              className="gold-btn w-full border border-[#141413] bg-[#F4F1EA] px-4 py-2.5 text-xs font-semibold text-[#141413] hover:bg-[#141413] hover:text-[#FAF9F6] whitespace-nowrap"
            >
              Verify Campus ID to Dispatch
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
