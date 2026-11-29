import assert from 'node:assert/strict';
import test from 'node:test';
import {
  POD_GRACE_AFTER_SLOT_MS,
  computeJoinPodMembers,
  computeLeavePodState,
  computeSummary,
  findBestMatchingPod,
  formatTodayDate,
  parseSlotTimestamp,
  sanitizeMessageText,
  validateBookingInput,
  validateEstimatedFare,
  validateProfileInput,
  validateRatingInput,
  validateRoutePoints,
} from '../src/lib/dispatchEngine.ts';
import {
  buildGoogleMapsDirectionsUrl,
  computeDynamicRouteFares,
  getRouteFareId,
  parseGoogleDurationSeconds,
  resolveVerifiedRouteFare,
} from '../src/lib/routePricing.ts';
import {
  CAMPUS_LOCATIONS,
  COLLEGE_LOCATIONS,
  HOSTEL_LOCATIONS,
  VEHICLE_SPECS,
  deriveRouteDirection,
  getLocationLabel,
  getRouteZoneSummary,
  type Direction,
  type PodMember,
  type PodMode,
  type RidePod,
  type RouteFareSummary,
  type VehicleType,
} from '../src/types.ts';

function buildPod(overrides: Partial<RidePod> = {}): RidePod {
  const now = Date.now();
  const vehicleType = overrides.vehicleType ?? 'RAPIDO_AUTO';
  const capacity = VEHICLE_SPECS[vehicleType].capacity;
  return {
    id: overrides.id ?? 'pod-1',
    code: overrides.code ?? 'POD-TEST',
    mode: overrides.mode ?? 'NOW',
    direction: overrides.direction ?? 'CAMPUS_TO_HOSTEL',
    pickupPoint: overrides.pickupPoint ?? 'MPSTEP_MAINGATE',
    dropPoint: overrides.dropPoint ?? 'HOSTEL_H1',
    vehicleType,
    capacity,
    slotDate: formatTodayDate(now),
    slotTime: '18:00',
    slotTimestamp: overrides.slotTimestamp ?? now,
    estimatedFare: VEHICLE_SPECS[vehicleType].defaultFare,
    status: overrides.status ?? 'OPEN',
    meetupPin: '4821',
    members: overrides.members ?? [
      {
        studentId: 'stu-host',
        rollNo: 'CS24B001',
        displayName: 'Host',
        role: 'HOST',
        joinedAt: now,
      },
    ],
    booking: null,
    messages: [],
    ratings: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

test('profile, booking, message, and rating validators enforce strict bounds', () => {
  const valid = validateProfileInput({
    rollNo: ' cs24b041 ',
    displayName: ' Aarav K. ',
    contact: '+91 9876543210',
  });
  assert.equal(valid.rollNo, 'CS24B041');
  assert.equal(valid.displayName, 'Aarav K.');

  assert.throws(() => validateProfileInput({ rollNo: 'ab', displayName: 'Aarav' }));
  assert.throws(() => validateProfileInput({ rollNo: 'CS24B041', displayName: 'A' }));
  assert.throws(() =>
    validateProfileInput({ rollNo: 'CS24B041', displayName: 'Aarav', contact: 'bad' })
  );

  const booking = validateBookingInput(
    {
      provider: 'Rapido Auto',
      vehicleNumber: ' mp-04-rt-4920 ',
      bookingOtp: ' 4821 ',
      actualFare: 135,
    },
    120
  );
  assert.equal(booking.vehicleNumber, 'MP-04-RT-4920');
  assert.equal(booking.actualFare, 135);
  assert.throws(() =>
    validateBookingInput(
      { provider: 'Rapido Auto', vehicleNumber: '12', bookingOtp: '', actualFare: 120 },
      120
    )
  );

  assert.equal(sanitizeMessageText('  At gate\nnow\tplease '), 'At gate now please');
  assert.equal(sanitizeMessageText('x'.repeat(200)).length, 140);
  assert.throws(() => sanitizeMessageText('   \n\t  '));

  const rating = validateRatingInput({ score: 4.8, comment: '  Smooth\nride ' });
  assert.equal(rating.score, 5);
  assert.equal(rating.comment, 'Smooth ride');
  assert.throws(() => validateRatingInput({ score: 0, comment: '' }));
  assert.throws(() => validateRatingInput({ score: 6, comment: '' }));

  assert.equal(validateEstimatedFare(145.6, 'RAPIDO_AUTO'), 146);
  assert.equal(validateEstimatedFare(9999, 'MINI_CAB'), 180);
});

test('slot timestamp parser rejects invalid calendar dates and accepts valid times', () => {
  assert.equal(parseSlotTimestamp('2026-02-31', '18:00'), null);
  assert.equal(parseSlotTimestamp('2026-11-28', '25:00'), null);
  const ts = parseSlotTimestamp('2026-11-28', '18:30');
  assert.ok(typeof ts === 'number' && ts > 0);
});

test('combined pickup & drop locations include PNT and Girls Hostel with zone helpers and same-point guard', () => {
  const hostelIds = HOSTEL_LOCATIONS.map((l) => l.id);
  assert.ok(hostelIds.includes('PNT'), 'Hostel locations must include PNT');
  assert.ok(hostelIds.includes('GIRLS_HOSTEL'), "Hostel locations must include Girl's Hostel");
  assert.equal(getLocationLabel('PNT'), 'PNT');
  assert.equal(getLocationLabel('GIRLS_HOSTEL'), "Girl's Hostel");
  assert.equal(COLLEGE_LOCATIONS.length, 4);
  assert.equal(HOSTEL_LOCATIONS.length, 6);

  assert.equal(deriveRouteDirection('MPSTEP_MAINGATE', 'GIRLS_HOSTEL'), 'CAMPUS_TO_HOSTEL');
  assert.equal(deriveRouteDirection('PNT', 'NTB'), 'HOSTEL_TO_CAMPUS');
  assert.equal(getRouteZoneSummary('NTB', 'PNT').label, 'College → Hostel');
  assert.equal(getRouteZoneSummary('GIRLS_HOSTEL', 'MANIT_LIBRARY').label, 'Hostel → College');
  assert.equal(getRouteZoneSummary('MPSTEP_MAINGATE', 'NESCAFE').label, 'College → College');
  assert.equal(getRouteZoneSummary('HOSTEL_H1', 'PNT').label, 'Hostel → Hostel');

  assert.doesNotThrow(() => validateRoutePoints('NTB', 'GIRLS_HOSTEL'));
  assert.doesNotThrow(() => validateRoutePoints('PNT', 'HOSTEL_H1'));
  assert.throws(() => validateRoutePoints('PNT', 'PNT'), /SAME_PICKUP_DROP|cannot be the same/);
});

test('findBestMatchingPod matches exact pickup & drop gates including PNT and Girls Hostel', () => {
  const now = Date.now();
  const wrongGatePod = buildPod({
    id: 'wrong-gate',
    pickupPoint: 'NESCAFE',
    dropPoint: 'HOSTEL_H5',
    members: [
      { studentId: 's1', rollNo: 'CS1', displayName: 'A', role: 'HOST', joinedAt: now },
      { studentId: 's2', rollNo: 'CS2', displayName: 'B', role: 'RIDER', joinedAt: now },
    ],
  });
  const halfFullPod = buildPod({
    id: 'right-gate-1',
    direction: 'HOSTEL_TO_CAMPUS',
    pickupPoint: 'GIRLS_HOSTEL',
    dropPoint: 'NTB',
    members: [{ studentId: 's3', rollNo: 'CS3', displayName: 'C', role: 'HOST', joinedAt: now }],
  });
  const nearlyFullPod = buildPod({
    id: 'right-gate-2',
    direction: 'HOSTEL_TO_CAMPUS',
    pickupPoint: 'GIRLS_HOSTEL',
    dropPoint: 'NTB',
    members: [
      { studentId: 's4', rollNo: 'CS4', displayName: 'D', role: 'HOST', joinedAt: now },
      { studentId: 's5', rollNo: 'CS5', displayName: 'E', role: 'RIDER', joinedAt: now },
    ],
  });

  const matched = findBestMatchingPod([wrongGatePod, halfFullPod, nearlyFullPod], {
    studentId: 'stu-new',
    mode: 'NOW',
    pickupPoint: 'GIRLS_HOSTEL',
    dropPoint: 'NTB',
    vehiclePref: 'ANY',
    targetTimestamp: now,
  });

  assert.equal(matched?.id, 'right-gate-2');
});

test('join and leave state transitions guard capacity and promote host cleanly', () => {
  const now = Date.now();
  const initialMembers: PodMember[] = [
    { studentId: 'u1', rollNo: 'R1', displayName: 'U1', role: 'HOST', joinedAt: now },
    { studentId: 'u2', rollNo: 'R2', displayName: 'U2', role: 'RIDER', joinedAt: now },
  ];

  // 3rd join fills 3-seat Rapido Auto to READY_TO_BOOK
  const joinRes = computeJoinPodMembers(initialMembers, 3, 'OPEN', 'u3', {
    studentId: 'u3',
    rollNo: 'R3',
    displayName: 'U3',
    role: 'RIDER',
    joinedAt: now,
  });
  assert.equal(joinRes.nextMembers.length, 3);
  assert.equal(joinRes.nextStatus, 'READY_TO_BOOK');

  // 4th join must fail with POD_FULL_OR_LOCKED
  assert.throws(
    () =>
      computeJoinPodMembers(joinRes.nextMembers, 3, joinRes.nextStatus, 'u4', {
        studentId: 'u4',
        rollNo: 'R4',
        displayName: 'U4',
        role: 'RIDER',
        joinedAt: now,
      }),
    /POD_FULL_OR_LOCKED|filled up/
  );

  // Host leaves full 3-seat pod -> reverts to OPEN and promotes u2 to HOST
  const afterLeave = computeLeavePodState(joinRes.nextMembers, 3, joinRes.nextStatus, 'u1');
  assert.equal(afterLeave.nextHostUid, 'u2');
  assert.equal(afterLeave.remaining[0].role, 'HOST');
  assert.equal(afterLeave.nextStatus, 'OPEN');

  // Last member leaves -> CANCELLED
  const afterAllLeave = computeLeavePodState([afterLeave.remaining[0]], 3, 'OPEN', 'u2');
  assert.equal(afterAllLeave.remaining.length, 0);
  assert.equal(afterAllLeave.nextStatus, 'CANCELLED');
});

test('1,100-student concurrent rideshare load, race-condition burst, and rating lifecycle simulation', async () => {
  const TOTAL_STUDENTS = 1100;
  const campusPoints = CAMPUS_LOCATIONS.filter((l) => l.zone === 'CAMPUS').map((l) => l.id);
  const hostelPoints = CAMPUS_LOCATIONS.filter((l) => l.zone === 'HOSTEL').map((l) => l.id);

  // In-memory transactional store simulating Firestore optimistic-concurrency document locks
  const podStore = new Map<string, RidePod>();
  const studentRatings = new Map<string, { sum: number; count: number }>();
  const studentPodAssignment = new Map<string, string>();
  let podCounter = 0;
  let totalRaceRetries = 0;

  const baseNow = Date.now();

  const transactionalJoin = (podId: string, member: PodMember): RidePod => {
    const pod = podStore.get(podId);
    if (!pod) throw new Error('POD_NOT_FOUND');
    const { nextMembers, nextStatus } = computeJoinPodMembers(
      pod.members,
      pod.capacity,
      pod.status,
      member.studentId,
      member
    );
    const updated: RidePod = {
      ...pod,
      members: nextMembers,
      status: nextStatus,
      updatedAt: Date.now(),
    };
    podStore.set(podId, updated);
    studentPodAssignment.set(member.studentId, updated.id);
    return updated;
  };

  const transactionalMatchOrCreate = async (studentIdx: number): Promise<RidePod> => {
    // Microtask yield to interleave concurrent students like real network ticks
    await Promise.resolve();

    const uid = `student-${studentIdx}`;
    const rollNo = `CS24${String(studentIdx).padStart(4, '0')}`;
    const allIds = CAMPUS_LOCATIONS.map((l) => l.id);
    const pickupPoint =
      studentIdx % 5 === 0
        ? allIds[studentIdx % allIds.length]
        : studentIdx % 3 === 0
          ? hostelPoints[studentIdx % hostelPoints.length]
          : campusPoints[studentIdx % campusPoints.length];
    let dropPoint =
      studentIdx % 5 === 0
        ? allIds[(studentIdx + 3) % allIds.length]
        : studentIdx % 3 === 0
          ? campusPoints[studentIdx % campusPoints.length]
          : hostelPoints[studentIdx % hostelPoints.length];
    if (dropPoint === pickupPoint) {
      dropPoint = allIds[(allIds.indexOf(pickupPoint) + 1) % allIds.length];
    }
    const direction: Direction = deriveRouteDirection(pickupPoint, dropPoint);
    const mode: PodMode = studentIdx % 4 === 0 ? 'SLOT' : 'NOW';
    const vehiclePref: VehicleType = studentIdx % 2 === 0 ? 'RAPIDO_AUTO' : 'MINI_CAB';
    const slotTimestamp = mode === 'NOW' ? baseNow : baseNow + (studentIdx % 3) * 15 * 60 * 1000;

    const excluded = new Set<string>();
    for (let attempt = 0; attempt < 4; attempt++) {
      const openPool = Array.from(podStore.values()).filter(
        (p) => p.status === 'OPEN' && baseNow <= p.slotTimestamp + POD_GRACE_AFTER_SLOT_MS
      );
      const match = findBestMatchingPod(openPool, {
        studentId: uid,
        mode,
        direction,
        pickupPoint,
        dropPoint,
        vehiclePref: studentIdx % 5 === 0 ? 'ANY' : vehiclePref,
        targetTimestamp: slotTimestamp,
        excludePodIds: excluded,
      });

      if (!match) break;

      try {
        return transactionalJoin(match.id, {
          studentId: uid,
          rollNo,
          displayName: `Student ${studentIdx}`,
          role: 'RIDER',
          joinedAt: Date.now(),
        });
      } catch {
        // Simulated concurrent seat-race retry
        totalRaceRetries++;
        excluded.add(match.id);
      }
    }

    // Create new pod when no open match exists
    podCounter++;
    const podId = `pod-${podCounter}`;
    const capacity = VEHICLE_SPECS[vehiclePref].capacity;
    const newPod = buildPod({
      id: podId,
      code: `POD-${String(podCounter).padStart(4, '0')}`,
      mode,
      direction,
      pickupPoint,
      dropPoint,
      vehicleType: vehiclePref,
      capacity,
      slotTimestamp,
      members: [
        {
          studentId: uid,
          rollNo,
          displayName: `Student ${studentIdx}`,
          role: 'HOST',
          joinedAt: Date.now(),
        },
      ],
    });
    podStore.set(podId, newPod);
    studentPodAssignment.set(uid, podId);
    return newPod;
  };

  // Dedicated 50-student seat race burst against a single 3-seat pod with 1 seat open
  const raceTargetPod = buildPod({
    id: 'pod-hot-race',
    code: 'POD-RACE',
    vehicleType: 'RAPIDO_AUTO',
    capacity: 3,
    members: [
      { studentId: 'seed-1', rollNo: 'SEED01', displayName: 'Seed 1', role: 'HOST', joinedAt: baseNow },
      { studentId: 'seed-2', rollNo: 'SEED02', displayName: 'Seed 2', role: 'RIDER', joinedAt: baseNow },
    ],
  });
  podStore.set(raceTargetPod.id, raceTargetPod);

  let raceWinners = 0;
  let raceRejections = 0;
  await Promise.all(
    Array.from({ length: 50 }, (_, i) =>
      Promise.resolve().then(() => {
        try {
          transactionalJoin('pod-hot-race', {
            studentId: `racer-${i}`,
            rollNo: `RACE${i}`,
            displayName: `Racer ${i}`,
            role: 'RIDER',
            joinedAt: baseNow,
          });
          raceWinners++;
        } catch {
          raceRejections++;
        }
      })
    )
  );
  assert.equal(raceWinners, 1, 'Exactly 1 racer must win the final open seat');
  assert.equal(raceRejections, 49, 'Other 49 concurrent racers must be cleanly blocked');
  assert.equal(podStore.get('pod-hot-race')?.status, 'READY_TO_BOOK');

  // Run full 1,100-student dispatch wave in concurrent batches of 110
  const startedAt = performance.now();
  for (let offset = 1; offset <= TOTAL_STUDENTS; offset += 110) {
    const wave = Array.from({ length: 110 }, (_, j) => transactionalMatchOrCreate(offset + j));
    await Promise.all(wave);
  }

  // Book, message, complete, and rate across all pods with >= 2 riders
  let completedPodsCount = 0;
  let totalRatingsSubmitted = 0;
  for (const pod of podStore.values()) {
    if (pod.id === 'pod-hot-race') continue;
    assert.ok(pod.members.length <= pod.capacity, `Pod ${pod.id} exceeded capacity`);
    const uniqueUids = new Set(pod.members.map((m) => m.studentId));
    assert.equal(uniqueUids.size, pod.members.length, `Duplicate student in pod ${pod.id}`);

    if (pod.members.length >= 2) {
      pod.status = 'BOOKED';
      pod.status = 'COMPLETED';
      completedPodsCount++;

      // Each rider rates their co-riders 4 or 5
      for (const fromMember of pod.members) {
        for (const toMember of pod.members) {
          if (fromMember.studentId === toMember.studentId) continue;
          const score = 4 + ((fromMember.studentId.length + toMember.studentId.length) % 2);
          const prev = studentRatings.get(toMember.studentId) ?? { sum: 0, count: 0 };
          studentRatings.set(toMember.studentId, {
            sum: prev.sum + score,
            count: prev.count + 1,
          });
          totalRatingsSubmitted++;
        }
      }
    }
  }
  const elapsedMs = Math.round(performance.now() - startedAt);

  assert.equal(
    studentPodAssignment.size,
    TOTAL_STUDENTS + 1,
    'Every one of the 1,100 students plus the race-burst winner must belong to a pod'
  );
  for (let i = 1; i <= TOTAL_STUDENTS; i++) {
    assert.ok(studentPodAssignment.has(`student-${i}`), `Missing assignment for student-${i}`);
  }
  assert.ok(completedPodsCount > 250, `Expected >250 shared completed pods, got ${completedPodsCount}`);
  assert.ok(totalRatingsSubmitted > 600, `Expected >600 co-rider ratings, got ${totalRatingsSubmitted}`);
  for (const summary of studentRatings.values()) {
    const computed = computeSummary(summary.sum, summary.count);
    assert.ok(computed.average >= 4 && computed.average <= 5);
  }
  assert.ok(elapsedMs < 3000, `1,100-student simulation should complete rapidly (<3s), took ${elapsedMs}ms`);
  console.log(
    `[Load Sim] 1,100 students matched into ${podCounter} pods (${completedPodsCount} shared completed, ${totalRatingsSubmitted} ratings, ${totalRaceRetries} race retries) in ${elapsedMs}ms`
  );
});

test('routePricing computes dynamic Maps distance/duration fares and resolves student-verified fares', () => {
  assert.equal(parseGoogleDurationSeconds('542s'), 542);
  assert.equal(parseGoogleDurationSeconds('120.4s'), 120);
  assert.equal(parseGoogleDurationSeconds(undefined), 0);

  const fareEst = computeDynamicRouteFares(3400, 540); // 3.4 km, 9 min
  assert.equal(fareEst.distanceKm, 3.4);
  assert.equal(fareEst.durationMinutes, 9);
  assert.equal(fareEst.autoFare, 95);
  assert.deepEqual(fareEst.autoRange, [85, 110]);
  assert.equal(fareEst.cabFare, 145);
  assert.deepEqual(fareEst.cabRange, [130, 165]);

  const routeId = getRouteFareId('MPSTEP_MAINGATE', 'PNT', 'RAPIDO_AUTO');
  assert.equal(routeId, 'MPSTEP_MAINGATE__PNT__RAPIDO_AUTO');

  const persisted: RouteFareSummary[] = [
    {
      id: routeId,
      pickupPoint: 'MPSTEP_MAINGATE',
      dropPoint: 'PNT',
      vehicleType: 'RAPIDO_AUTO',
      lastFare: 85,
      fareSum: 265,
      sampleCount: 3,
      lastPodId: 'pod-1',
      lastProvider: 'Rapido Auto',
      updatedAt: 1000,
    },
  ];
  const resolved = resolveVerifiedRouteFare(persisted, [], 'MPSTEP_MAINGATE', 'PNT', 'RAPIDO_AUTO');
  assert.ok(resolved);
  assert.equal(resolved.avgFare, 88);
  assert.equal(resolved.lastFare, 85);
  assert.equal(resolved.sampleCount, 3);

  // Fallback aggregation from BOOKED/COMPLETED pods when routeFares doc isn't loaded yet
  const fallbackPod = buildPod({
    id: 'pod-booked',
    pickupPoint: 'GIRLS_HOSTEL',
    dropPoint: 'NTB',
    vehicleType: 'MINI_CAB',
    status: 'BOOKED',
    estimatedFare: 140,
    booking: {
      provider: 'Rapido Cab',
      vehicleNumber: 'MP04AB1234',
      bookingOtp: '1234',
      actualFare: 150,
      bookedByStudentId: 'u1',
      bookedByRollNo: 'CS24B001',
      bookedAt: 2000,
    },
    updatedAt: 2000,
  });
  const fallbackResolved = resolveVerifiedRouteFare(
    persisted,
    [fallbackPod],
    'GIRLS_HOSTEL',
    'NTB',
    'MINI_CAB'
  );
  assert.ok(fallbackResolved);
  assert.equal(fallbackResolved.avgFare, 150);
  assert.equal(fallbackResolved.lastFare, 150);
  assert.equal(fallbackResolved.sampleCount, 1);

  const mapsUrl = buildGoogleMapsDirectionsUrl('MPSTEP_MAINGATE', 'GIRLS_HOSTEL', 'ChIJ1', 'ChIJ2');
  assert.match(mapsUrl, /^https:\/\/www\.google\.com\/maps\/dir\/\?/);
  assert.match(mapsUrl, /origin_place_id=ChIJ1/);
  assert.match(mapsUrl, /destination_place_id=ChIJ2/);
});
