import { useState } from 'react';
import { ArrowLeftRight, ExternalLink, MapPin } from 'lucide-react';
import { useRouteEstimate } from '../hooks/useRouteEstimate.ts';
import {
  RAPIDO_BOOKING_URL,
  buildGoogleMapsDirectionsUrl,
  resolveVerifiedRouteFare,
} from '../lib/routePricing.ts';
import { LiveRouteMap, getClientMapsApiKey } from './LiveRouteMap.tsx';
import {
  COLLEGE_LOCATIONS,
  HOSTEL_LOCATIONS,
  VEHICLE_SPECS,
  getLocationLabel,
  getRouteZoneSummary,
  type RidePod,
  type RouteFareSummary,
} from '../types.ts';

interface FareMatrixViewProps {
  routeFares: RouteFareSummary[];
  pods: RidePod[];
}

export function FareMatrixView({ routeFares, pods }: FareMatrixViewProps) {
  const [pickupPoint, setPickupPoint] = useState('MPSTEP_MAINGATE');
  const [dropPoint, setDropPoint] = useState('HOSTEL_H1');
  const { estimate: routeEstimate, loading: routeLoading } = useRouteEstimate(
    pickupPoint,
    dropPoint
  );

  const hasInteractiveMap = Boolean(getClientMapsApiKey());
  const routeZone = getRouteZoneSummary(pickupPoint, dropPoint);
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
  const mapsDirectionsUrl = buildGoogleMapsDirectionsUrl(
    pickupPoint,
    dropPoint,
    routeEstimate?.originPlace?.placeId,
    routeEstimate?.destinationPlace?.placeId
  );

  const handlePickupChange = (next: string) => {
    if (next === dropPoint) setDropPoint(pickupPoint);
    setPickupPoint(next);
  };

  const handleDropChange = (next: string) => {
    if (next === pickupPoint) setPickupPoint(dropPoint);
    setDropPoint(next);
  };

  const handleSwap = () => {
    setPickupPoint(dropPoint);
    setDropPoint(pickupPoint);
  };

  const rows = [
    { base: 90, auto3: 30, cab4: 23, savingsAuto: '67%', savingsCab: '74%' },
    { base: 120, auto3: 40, cab4: 30, savingsAuto: '67%', savingsCab: '75%' },
    { base: 150, auto3: 50, cab4: 38, savingsAuto: '67%', savingsCab: '75%' },
    { base: 180, auto3: 60, cab4: 45, savingsAuto: '67%', savingsCab: '75%' },
    { base: 240, auto3: 80, cab4: 60, savingsAuto: '67%', savingsCab: '75%' },
  ];

  const rules = [
    {
      step: '01',
      accent: 'text-blue-700',
      title: 'Verify Campus Identity',
      detail: 'Students verify Roll Number and College Email before posting or joining any pod.',
    },
    {
      step: '02',
      accent: 'text-orange-600',
      title: 'Match by Free Now or Time Slot',
      detail:
        'Broadcast Free Now for immediate departure (30m TTL) or schedule an advance HH:MM slot.',
    },
    {
      step: '03',
      accent: 'text-amber-600',
      title: 'Confirm 4-Digit Meetup PIN at Gate',
      detail:
        'Pod members receive a private 4-digit PIN to verify co-riders physically before boarding.',
    },
    {
      step: '04',
      accent: 'text-emerald-700',
      title: 'Lock Booking & Split Evenly',
      detail:
        'One member records the Rapido Auto or Cab plate and OTP; total fare splits evenly across riders.',
    },
  ];

  return (
    <div className="space-y-7">
      {/* Interactive Route Estimator & Student-Verified Fare Lookup */}
      <div
        className="gold-card enter-up p-7 sm:p-8"
        style={{ '--stagger': '60ms' } as React.CSSProperties}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="eyebrow">Live Distance, ETA &amp; Student Fares</div>
            <h2 className="mt-2 font-display text-2xl font-bold tracking-[-0.03em] text-[#141413]">
              Campus Route Estimator &amp; Rapido Check
            </h2>
            <p className="mt-2 max-w-[65ch] text-sm leading-relaxed text-[#57534E]">
              Live Google Maps distance and traffic travel time paired with student-confirmed fares
              from real pod bookings. Open Rapido anytime to check instant app surge pricing.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={mapsDirectionsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="gold-btn inline-flex items-center gap-1.5 border border-[rgba(20,20,19,0.16)] bg-white px-3.5 py-2 text-xs font-semibold text-[#1E3A8A] hover:border-[#1E3A8A] whitespace-nowrap"
            >
              <MapPin className="h-3.5 w-3.5" />
              <span>Google Maps</span>
              <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href={RAPIDO_BOOKING_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="gold-btn inline-flex items-center gap-1.5 bg-[#EA580C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#C2410C] whitespace-nowrap"
            >
              <span>Check on Rapido</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>

        {/* Route Picker */}
        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
          <div>
            <label htmlFor="matrixPickup" className="eyebrow block">
              Pickup Location
            </label>
            <select
              id="matrixPickup"
              value={pickupPoint}
              onChange={(e) => handlePickupChange(e.target.value)}
              className="gold-input mt-1.5 w-full border border-[rgba(20,20,19,0.16)] bg-white px-3.5 py-2.5 text-xs font-semibold text-[#141413]"
            >
              <optgroup label="College">
                {COLLEGE_LOCATIONS.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Hostel">
                {HOSTEL_LOCATIONS.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>

          <button
            type="button"
            onClick={handleSwap}
            aria-label="Swap route pickup and drop"
            className="gold-btn inline-flex items-center justify-center gap-1.5 border border-[rgba(20,20,19,0.16)] bg-[#F4F1EA] px-3.5 py-2.5 text-xs font-semibold text-[#141413] hover:border-[#141413] hover:bg-white whitespace-nowrap"
          >
            <ArrowLeftRight className="h-3.5 w-3.5 text-[#EA580C]" />
            <span>Swap</span>
          </button>

          <div>
            <label htmlFor="matrixDrop" className="eyebrow block">
              Drop Location
            </label>
            <select
              id="matrixDrop"
              value={dropPoint}
              onChange={(e) => handleDropChange(e.target.value)}
              className="gold-input mt-1.5 w-full border border-[rgba(20,20,19,0.16)] bg-white px-3.5 py-2.5 text-xs font-semibold text-[#141413]"
            >
              <optgroup label="College">
                {COLLEGE_LOCATIONS.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Hostel">
                {HOSTEL_LOCATIONS.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
        </div>

        {/* Route Telemetry Strip */}
        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="gold-panel-inset p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="eyebrow">Maps Distance &amp; ETA</span>
              <span className={`font-mono text-[10px] ${routeZone.toneClass}`}>
                {routeZone.label}
              </span>
            </div>
            <div className="mt-2 font-mono text-lg font-bold text-[#141413] tabular-nums">
              {routeLoading
                ? 'Calculating...'
                : routeEstimate?.ok && routeEstimate.distanceKm
                  ? `${routeEstimate.distanceKm} km · ${routeEstimate.durationMinutes} min`
                  : 'Route Ready'}
            </div>
            <div className="mt-1 text-[11px] text-[#57534E]">
              {routeEstimate?.ok && routeEstimate.staticDurationMinutes
                ? `Typical ${routeEstimate.staticDurationMinutes} min · Traffic-aware Routes API`
                : routeEstimate?.message || 'Live traffic estimate when Maps API key is active'}
            </div>
          </div>

          <div className="gold-panel-inset p-4">
            <div className="eyebrow text-amber-800">Rapido Auto (3 Seats)</div>
            <div className="mt-2 font-mono text-lg font-bold text-[#141413] tabular-nums">
              {autoVerified
                ? `₹${autoVerified.avgFare} verified avg`
                : routeEstimate?.ok && routeEstimate.fares
                  ? `~₹${routeEstimate.fares.autoRange[0]}–${routeEstimate.fares.autoRange[1]} est.`
                  : `~₹${VEHICLE_SPECS.RAPIDO_AUTO.defaultFare} base`}
            </div>
            <div className="mt-1 font-mono text-[11px] text-[#57534E] tabular-nums">
              {autoVerified
                ? `Last ₹${autoVerified.lastFare} · ${autoVerified.sampleCount} ${
                    autoVerified.sampleCount === 1 ? 'ride' : 'rides'
                  } · ₹${Math.ceil(autoVerified.avgFare / 3)}/seat`
                : routeEstimate?.ok && routeEstimate.fares
                  ? `~₹${Math.ceil(routeEstimate.fares.autoFare / 3)} / student split`
                  : '₹40 / student split at base fare'}
            </div>
          </div>

          <div className="gold-panel-inset p-4">
            <div className="eyebrow text-[#1E3A8A]">Mini Cab (4 Seats)</div>
            <div className="mt-2 font-mono text-lg font-bold text-[#141413] tabular-nums">
              {cabVerified
                ? `₹${cabVerified.avgFare} verified avg`
                : routeEstimate?.ok && routeEstimate.fares
                  ? `~₹${routeEstimate.fares.cabRange[0]}–${routeEstimate.fares.cabRange[1]} est.`
                  : `~₹${VEHICLE_SPECS.MINI_CAB.defaultFare} base`}
            </div>
            <div className="mt-1 font-mono text-[11px] text-[#57534E] tabular-nums">
              {cabVerified
                ? `Last ₹${cabVerified.lastFare} · ${cabVerified.sampleCount} ${
                    cabVerified.sampleCount === 1 ? 'ride' : 'rides'
                  } · ₹${Math.ceil(cabVerified.avgFare / 4)}/seat`
                : routeEstimate?.ok && routeEstimate.fares
                  ? `~₹${Math.ceil(routeEstimate.fares.cabFare / 4)} / student split`
                  : '₹45 / student split at base fare'}
            </div>
          </div>
        </div>

        {hasInteractiveMap && (
          <div className="mt-5">
            <LiveRouteMap
              pickupPoint={pickupPoint}
              dropPoint={dropPoint}
              originPlaceId={routeEstimate?.originPlace?.placeId}
              destinationPlaceId={routeEstimate?.destinationPlace?.placeId}
            />
          </div>
        )}
      </div>

      {/* Student-Verified Fares Recorded by Pods */}
      {routeFares.length > 0 && (
        <div className="gold-card p-7 sm:p-8" data-reveal>
          <div className="eyebrow">Community Price History</div>
          <h3 className="mt-2 font-display text-xl font-bold tracking-[-0.025em] text-[#141413]">
            Student-Verified Route Fares
          </h3>
          <p className="mt-1.5 text-xs text-[#57534E]">
            Aggregated directly from confirmed pod bookings shared by students on campus.
          </p>

          <div className="mt-5 overflow-x-auto rounded-[10px] border border-[rgba(20,20,19,0.08)]">
            <table className="gold-table text-left text-xs">
              <thead>
                <tr>
                  <th className="py-3.5 pl-5 pr-4">Route</th>
                  <th className="px-4 py-3.5">Vehicle</th>
                  <th className="px-4 py-3.5">Verified Avg</th>
                  <th className="px-4 py-3.5">Last Fare</th>
                  <th className="px-4 py-3.5">Per Seat</th>
                  <th className="py-3.5 pl-4 pr-5 text-right">Rides</th>
                </tr>
              </thead>
              <tbody className="font-mono tabular-nums">
                {routeFares.map((rf) => {
                  const avg = Math.round(rf.fareSum / Math.max(rf.sampleCount, 1));
                  const cap = VEHICLE_SPECS[rf.vehicleType].capacity;
                  return (
                    <tr key={rf.id}>
                      <td className="py-3.5 pl-5 pr-4 font-sans font-semibold text-[#141413]">
                        {getLocationLabel(rf.pickupPoint)} → {getLocationLabel(rf.dropPoint)}
                      </td>
                      <td className="px-4 py-3.5 font-sans text-[#57534E]">
                        {VEHICLE_SPECS[rf.vehicleType].label}
                      </td>
                      <td className="px-4 py-3.5 font-bold text-[#047857]">₹{avg}</td>
                      <td className="px-4 py-3.5 font-semibold text-[#141413]">₹{rf.lastFare}</td>
                      <td className="px-4 py-3.5 text-[#1E3A8A]">₹{Math.ceil(avg / cap)} / pax</td>
                      <td className="py-3.5 pl-4 pr-5 text-right font-semibold text-[#57534E]">
                        {rf.sampleCount}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Standard Split Matrix */}
      <div className="gold-card p-7 sm:p-8" data-reveal>
        <div className="eyebrow">Cost Breakdown</div>
        <h2 className="mt-2 font-display text-2xl font-bold tracking-[-0.03em] text-[#141413]">
          Fare Split Matrix (3-Seat Auto vs. 4-Seat Cab)
        </h2>
        <p className="mt-2 max-w-[65ch] text-sm leading-relaxed text-[#57534E]">
          Reference per-student split when booking shared Rapido Auto (3 seats) or Mini Cab (4
          seats) between campus and hostel.
        </p>

        <div className="mt-6 overflow-x-auto rounded-[10px] border border-[rgba(20,20,19,0.08)]">
          <table className="gold-table text-left text-xs">
            <thead>
              <tr>
                <th className="py-3.5 pl-5 pr-4">Total Trip Fare</th>
                <th className="px-4 py-3.5 text-amber-800">Rapido Auto (3 pax)</th>
                <th className="px-4 py-3.5">Auto Savings</th>
                <th className="px-4 py-3.5 text-[#1E3A8A]">Mini Cab (4 pax)</th>
                <th className="py-3.5 pl-4 pr-5 text-right">Cab Savings</th>
              </tr>
            </thead>
            <tbody className="font-mono tabular-nums">
              {rows.map((r) => (
                <tr key={r.base}>
                  <td className="py-4 pl-5 pr-4 font-bold text-[#141413]">₹{r.base}</td>
                  <td className="px-4 py-4 font-semibold text-[#141413]">₹{r.auto3} / student</td>
                  <td className="px-4 py-4 font-semibold text-[#047857]">{r.savingsAuto}</td>
                  <td className="px-4 py-4 font-semibold text-[#141413]">₹{r.cab4} / student</td>
                  <td className="py-4 pl-4 pr-5 text-right font-semibold text-[#047857]">
                    {r.savingsCab}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="gold-card p-7 sm:p-8" data-reveal>
        <div className="eyebrow">Safety &amp; Boarding</div>
        <h3 className="mt-2 font-display text-xl font-bold tracking-[-0.025em] text-[#141413]">
          Campus-Hostel Security &amp; Boarding Protocol
        </h3>
        <div className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2">
          {rules.map((rule) => (
            <div
              key={rule.step}
              className="gold-panel-inset p-5 transition-colors duration-200 hover:border-[rgba(20,20,19,0.16)]"
            >
              <div className={`font-mono text-xs font-bold tracking-wider ${rule.accent}`}>
                {rule.step}
              </div>
              <div className="mt-1.5 font-display text-sm font-semibold text-[#141413]">
                {rule.title}
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[#57534E]">{rule.detail}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
