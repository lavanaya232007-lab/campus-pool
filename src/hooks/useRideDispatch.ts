import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  increment,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { OperationType, auth, db, googleProvider, handleFirestoreError } from '../firebase.ts';
import {
  DispatchError,
  FREE_NOW_TTL_MS,
  POD_GRACE_AFTER_SLOT_MS,
  computeJoinPodMembers,
  computeLeavePodState,
  computeSummary,
  findBestMatchingPod,
  formatHHMM,
  formatTodayDate,
  generatePin,
  generatePodCode,
  parseSlotTimestamp,
  sanitizeMessageText,
  validateBookingInput,
  validateEstimatedFare,
  validateProfileInput,
  validateRatingInput,
  validateRoutePoints,
} from '../lib/dispatchEngine.ts';
import {
  VEHICLE_SPECS,
  deriveRouteDirection,
  type AppStateSnapshot,
  type BookingDetails,
  type Direction,
  type DispatchMessage,
  type FreeNowEntry,
  type PodMember,
  type PodMode,
  type PodRating,
  type PodStatus,
  type RidePod,
  type RouteFareSummary,
  type StudentSession,
  type VehiclePreference,
  type VehicleType,
} from '../types.ts';
import { getRouteFareId } from '../lib/routePricing.ts';

interface SaveProfileInput {
  rollNo: string;
  displayName: string;
  contact?: string;
}

interface AvailabilityInput {
  direction: Direction;
  pickupPoint: string;
  dropPoint: string;
  vehiclePref: VehiclePreference;
  note: string;
  autoMatch: boolean;
  estimatedFare?: number;
}

interface PodCreateInput {
  mode: PodMode;
  direction: Direction;
  pickupPoint: string;
  dropPoint: string;
  vehicleType: VehicleType;
  slotDate: string;
  slotTime: string;
  estimatedFare?: number;
}

interface BookPodInput {
  provider: 'Rapido Auto' | 'Rapido Cab' | 'Uber / Ola Cab';
  vehicleNumber: string;
  bookingOtp: string;
  actualFare: number;
}

interface FirestoreStudentPublic {
  uid: string;
  rollNo: string;
  displayName: string;
  ratingSum: number;
  ratingCount: number;
  lastRatingId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

interface FirestoreFreeNowDoc {
  uid: string;
  rollNo: string;
  displayName: string;
  direction: Direction;
  pickupPoint: string;
  dropPoint: string;
  vehiclePref: VehiclePreference;
  note: string;
  ratingAverage: number;
  ratingCount: number;
  active: boolean;
  bundledPodId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
  expiresAt: number;
}

interface FirestorePodMember {
  uid: string;
  rollNo: string;
  displayName: string;
  role: 'HOST' | 'RIDER';
  joinedAt: number;
  ratingAverage: number;
  ratingCount: number;
}

interface FirestorePodDoc {
  id: string;
  code: string;
  mode: PodMode;
  direction: Direction;
  pickupPoint: string;
  dropPoint: string;
  vehicleType: VehicleType;
  capacity: 3 | 4;
  slotDate: string;
  slotTime: string;
  slotTimestamp: number;
  estimatedFare: number;
  status: PodStatus;
  hostUid: string;
  memberUids: string[];
  members: FirestorePodMember[];
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

interface FirestoreDispatchSecretsDoc {
  podId: string;
  meetupPin: string;
  booking: (BookingDetails & { bookedByUid: string }) | null;
  memberContacts: Record<string, string>;
  messages: Array<{
    id: string;
    uid: string;
    rollNo: string;
    displayName: string;
    text: string;
    createdAt: number;
  }>;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

interface FirestoreRatingDoc {
  id: string;
  podId: string;
  fromUid: string;
  fromRollNo: string;
  toUid: string;
  toRollNo: string;
  score: number;
  comment: string;
  createdAt?: Timestamp;
}

interface FirestoreRouteFareDoc {
  id: string;
  pickupPoint: string;
  dropPoint: string;
  vehicleType: VehicleType;
  lastFare: number;
  fareSum: number;
  sampleCount: number;
  lastPodId: string;
  lastProvider: 'Rapido Auto' | 'Rapido Cab' | 'Uber / Ola Cab';
  updatedAt?: Timestamp;
}

// Query bounds engineered for 1,100+ concurrent students without composite indexes or read amplification
const FREE_NOW_QUERY_LIMIT = 120;
const OPEN_PODS_QUERY_LIMIT = 150;
const ACTIVE_BUSY_PODS_QUERY_LIMIT = 50;
const MY_PODS_QUERY_LIMIT = 40;
const RATINGS_QUERY_LIMIT = 100;
const ROUTE_FARES_QUERY_LIMIT = 80;

function toMillis(ts: Timestamp | number | undefined, fallback = Date.now()): number {
  if (typeof ts === 'number') return ts;
  if (ts && typeof ts.toMillis === 'function') return ts.toMillis();
  return fallback;
}

function isPermissionDeniedError(err: unknown): boolean {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = String((err as { code?: unknown }).code);
    if (code === 'permission-denied' || code === 'PERMISSION_DENIED') return true;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('Missing or insufficient permissions') || msg.includes('permission-denied');
}

function docToRidePod(
  p: FirestorePodDoc,
  secrets: FirestoreDispatchSecretsDoc | null,
  ratings: PodRating[],
  fallbackNow = Date.now()
): RidePod {
  const isMySecrets = Boolean(secrets && secrets.podId === p.id);
  const contacts = isMySecrets && secrets ? secrets.memberContacts : {};

  const members: PodMember[] = p.members.map((m) => ({
    studentId: m.uid,
    rollNo: m.rollNo,
    displayName: m.displayName,
    role: m.role,
    joinedAt: m.joinedAt,
    ratingSummary: { average: m.ratingAverage, count: m.ratingCount },
    ...(contacts[m.uid] ? { contact: contacts[m.uid] } : {}),
  }));

  const messages: DispatchMessage[] =
    isMySecrets && secrets
      ? secrets.messages.map((msg) => ({
          id: msg.id,
          studentId: msg.uid,
          rollNo: msg.rollNo,
          displayName: msg.displayName,
          text: msg.text,
          createdAt: msg.createdAt,
        }))
      : [];

  const booking: BookingDetails | null =
    isMySecrets && secrets && secrets.booking
      ? {
          provider: secrets.booking.provider,
          vehicleNumber: secrets.booking.vehicleNumber,
          bookingOtp: secrets.booking.bookingOtp,
          actualFare: secrets.booking.actualFare,
          bookedByStudentId: secrets.booking.bookedByUid,
          bookedByRollNo: secrets.booking.bookedByRollNo,
          bookedAt: secrets.booking.bookedAt,
        }
      : null;

  return {
    id: p.id,
    code: p.code,
    mode: p.mode,
    direction: p.direction,
    pickupPoint: p.pickupPoint,
    dropPoint: p.dropPoint,
    vehicleType: p.vehicleType,
    capacity: p.capacity,
    slotDate: p.slotDate,
    slotTime: p.slotTime,
    slotTimestamp: p.slotTimestamp,
    estimatedFare: p.estimatedFare,
    status: p.status,
    meetupPin: isMySecrets && secrets ? secrets.meetupPin : null,
    members,
    booking,
    messages,
    ratings: ratings.filter((r) => r.podId === p.id),
    createdAt: toMillis(p.createdAt, fallbackNow),
    updatedAt: toMillis(p.updatedAt, fallbackNow),
  };
}

export function useRideDispatch() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [publicProfile, setPublicProfile] = useState<FirestoreStudentPublic | null>(null);
  const [privateContact, setPrivateContact] = useState<string>('');
  const [profileLoaded, setProfileLoaded] = useState(false);

  const [freeNowQueue, setFreeNowQueue] = useState<FreeNowEntry[]>([]);
  const [openPodsMap, setOpenPodsMap] = useState<Record<string, FirestorePodDoc>>({});
  const [busyPodsMap, setBusyPodsMap] = useState<Record<string, FirestorePodDoc>>({});
  const [myPodsMap, setMyPodsMap] = useState<Record<string, FirestorePodDoc>>({});
  const [confirmedSecretPodIds, setConfirmedSecretPodIds] = useState<Record<string, true>>({});
  const [suppressedSecretPodIds, setSuppressedSecretPodIds] = useState<Record<string, true>>({});
  const [secretsRetryAttempt, setSecretsRetryAttempt] = useState(0);
  const [activeSecrets, setActiveSecrets] = useState<FirestoreDispatchSecretsDoc | null>(null);
  const [givenRatingsMap, setGivenRatingsMap] = useState<Record<string, PodRating>>({});
  const [receivedRatingsMap, setReceivedRatingsMap] = useState<Record<string, PodRating>>({});
  const [routeFares, setRouteFares] = useState<RouteFareSummary[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fatalError, setFatalError] = useState<Error | null>(null);
  const leavingPodIdsRef = useRef<Set<string>>(new Set());

  const captureSnapshotError = useCallback((err: unknown, op: OperationType, path: string) => {
    try {
      handleFirestoreError(err, op, path);
    } catch (wrapped) {
      setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
    }
  }, []);

  // 1. Auth state listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        setPublicProfile(null);
        setPrivateContact('');
        setProfileLoaded(true);
        setFreeNowQueue([]);
        setOpenPodsMap({});
        setBusyPodsMap({});
        setMyPodsMap({});
        setConfirmedSecretPodIds({});
        setSuppressedSecretPodIds({});
        leavingPodIdsRef.current.clear();
        setActiveSecrets(null);
        setGivenRatingsMap({});
        setReceivedRatingsMap({});
        setRouteFares([]);
        setLoading(false);
      } else {
        setProfileLoaded(false);
        setLoading(true);
      }
    });
    return () => unsub();
  }, []);

  // 2. Student profile + private contact listener (only when authenticated)
  useEffect(() => {
    if (!authReady || !firebaseUser) return;

    const studentPath = `students/${firebaseUser.uid}`;
    const unsubStudent = onSnapshot(
      doc(db, 'students', firebaseUser.uid),
      (snap) => {
        if (snap.exists()) {
          setPublicProfile(snap.data() as FirestoreStudentPublic);
        } else {
          setPublicProfile(null);
        }
        setProfileLoaded(true);
      },
      (err) => {
        captureSnapshotError(err, OperationType.GET, studentPath);
      }
    );

    const privatePath = `students/${firebaseUser.uid}/private/info`;
    const unsubPrivate = onSnapshot(
      doc(db, 'students', firebaseUser.uid, 'private', 'info'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as { contact?: string };
          setPrivateContact(data.contact ?? '');
        } else {
          setPrivateContact('');
        }
      },
      (err) => {
        captureSnapshotError(err, OperationType.GET, privatePath);
      }
    );

    return () => {
      unsubStudent();
      unsubPrivate();
    };
  }, [authReady, firebaseUser, captureSnapshotError]);

  // 3. Bounded realtime dispatch listeners (strictly gated behind authenticated verified user)
  useEffect(() => {
    if (!authReady || !firebaseUser || !firebaseUser.emailVerified) return;

    const uid = firebaseUser.uid;
    let queueLoaded = false;
    let openPodsLoaded = false;
    let busyPodsLoaded = false;
    const markReady = () => {
      if (queueLoaded && openPodsLoaded && busyPodsLoaded) {
        setLoading(false);
      }
    };

    // Bounded Free Now Queue
    const qFree = query(
      collection(db, 'freeNowQueue'),
      where('active', '==', true),
      limit(FREE_NOW_QUERY_LIMIT)
    );
    const unsubFree = onSnapshot(
      qFree,
      (snap) => {
        const now = Date.now();
        const items: FreeNowEntry[] = [];
        let ownExpired = false;
        snap.forEach((docSnap) => {
          const d = docSnap.data() as FirestoreFreeNowDoc;
          if (d.expiresAt > now) {
            items.push({
              id: d.uid,
              studentId: d.uid,
              rollNo: d.rollNo,
              displayName: d.displayName,
              direction: d.direction,
              pickupPoint: d.pickupPoint,
              dropPoint: d.dropPoint,
              vehiclePref: d.vehiclePref,
              note: d.note,
              ratingSummary: { average: d.ratingAverage, count: d.ratingCount },
              createdAt: toMillis(d.createdAt, now),
              expiresAt: d.expiresAt,
            });
          } else if (d.uid === uid) {
            ownExpired = true;
          }
        });
        if (ownExpired) {
          void deleteDoc(doc(db, 'freeNowQueue', uid)).catch(() => {
            // Non-blocking opportunistic self-cleanup
          });
        }
        items.sort((a, b) => b.createdAt - a.createdAt);
        setFreeNowQueue(items);
        queueLoaded = true;
        markReady();
      },
      (err) => captureSnapshotError(err, OperationType.LIST, 'freeNowQueue')
    );

    // Bounded Open Pods (isolated from READY_TO_BOOK/BOOKED so old busy pods never crowd out OPEN seats)
    const qOpenPods = query(
      collection(db, 'pods'),
      where('status', '==', 'OPEN'),
      limit(OPEN_PODS_QUERY_LIMIT)
    );
    const unsubOpenPods = onSnapshot(
      qOpenPods,
      (snap) => {
        const next: Record<string, FirestorePodDoc> = {};
        snap.forEach((docSnap) => {
          const d = docSnap.data() as FirestorePodDoc;
          next[d.id] = d;
        });
        setOpenPodsMap(next);
        openPodsLoaded = true;
        markReady();
      },
      (err) => captureSnapshotError(err, OperationType.LIST, 'pods')
    );

    // Bounded Ready/Booked Pods
    const qBusyPods = query(
      collection(db, 'pods'),
      where('status', 'in', ['READY_TO_BOOK', 'BOOKED']),
      limit(ACTIVE_BUSY_PODS_QUERY_LIMIT)
    );
    const unsubBusyPods = onSnapshot(
      qBusyPods,
      (snap) => {
        const next: Record<string, FirestorePodDoc> = {};
        snap.forEach((docSnap) => {
          const d = docSnap.data() as FirestorePodDoc;
          next[d.id] = d;
        });
        setBusyPodsMap(next);
        busyPodsLoaded = true;
        markReady();
      },
      (err) => captureSnapshotError(err, OperationType.LIST, 'pods')
    );

    // My Pods (including COMPLETED)
    const qMyPods = query(
      collection(db, 'pods'),
      where('memberUids', 'array-contains', uid),
      limit(MY_PODS_QUERY_LIMIT)
    );
    const unsubMyPods = onSnapshot(
      qMyPods,
      (snap) => {
        const next: Record<string, FirestorePodDoc> = {};
        const nextConfirmed: Record<string, true> = {};
        snap.forEach((docSnap) => {
          const d = docSnap.data() as FirestorePodDoc;
          next[d.id] = d;
          if (
            !docSnap.metadata.hasPendingWrites &&
            Array.isArray(d.memberUids) &&
            d.memberUids.includes(uid) &&
            d.status !== 'CANCELLED' &&
            d.status !== 'COMPLETED'
          ) {
            nextConfirmed[d.id] = true;
          }
        });
        setMyPodsMap(next);
        setConfirmedSecretPodIds(nextConfirmed);
      },
      (err) => captureSnapshotError(err, OperationType.LIST, 'pods')
    );

    // Ratings given & received by current user
    const qGiven = query(
      collection(db, 'ratings'),
      where('fromUid', '==', uid),
      limit(RATINGS_QUERY_LIMIT)
    );
    const unsubGiven = onSnapshot(
      qGiven,
      (snap) => {
        const next: Record<string, PodRating> = {};
        snap.forEach((docSnap) => {
          const r = docSnap.data() as FirestoreRatingDoc;
          next[r.id] = {
            id: r.id,
            podId: r.podId,
            fromStudentId: r.fromUid,
            fromRollNo: r.fromRollNo,
            toStudentId: r.toUid,
            toRollNo: r.toRollNo,
            score: r.score,
            comment: r.comment,
            createdAt: toMillis(r.createdAt),
          };
        });
        setGivenRatingsMap(next);
      },
      (err) => captureSnapshotError(err, OperationType.LIST, 'ratings')
    );

    const qReceived = query(
      collection(db, 'ratings'),
      where('toUid', '==', uid),
      limit(RATINGS_QUERY_LIMIT)
    );
    const unsubReceived = onSnapshot(
      qReceived,
      (snap) => {
        const next: Record<string, PodRating> = {};
        snap.forEach((docSnap) => {
          const r = docSnap.data() as FirestoreRatingDoc;
          next[r.id] = {
            id: r.id,
            podId: r.podId,
            fromStudentId: r.fromUid,
            fromRollNo: r.fromRollNo,
            toStudentId: r.toUid,
            toRollNo: r.toRollNo,
            score: r.score,
            comment: r.comment,
            createdAt: toMillis(r.createdAt),
          };
        });
        setReceivedRatingsMap(next);
      },
      (err) => captureSnapshotError(err, OperationType.LIST, 'ratings')
    );

    // Non-PII student-verified route fare aggregates
    const qRouteFares = query(collection(db, 'routeFares'), limit(ROUTE_FARES_QUERY_LIMIT));
    const unsubRouteFares = onSnapshot(
      qRouteFares,
      (snap) => {
        const items: RouteFareSummary[] = [];
        snap.forEach((docSnap) => {
          const rf = docSnap.data() as FirestoreRouteFareDoc;
          items.push({
            id: rf.id,
            pickupPoint: rf.pickupPoint,
            dropPoint: rf.dropPoint,
            vehicleType: rf.vehicleType,
            lastFare: rf.lastFare,
            fareSum: rf.fareSum,
            sampleCount: rf.sampleCount,
            lastPodId: rf.lastPodId,
            lastProvider: rf.lastProvider,
            updatedAt: toMillis(rf.updatedAt),
          });
        });
        items.sort((a, b) => b.updatedAt - a.updatedAt);
        setRouteFares(items);
      },
      (err) => captureSnapshotError(err, OperationType.LIST, 'routeFares')
    );

    return () => {
      unsubFree();
      unsubOpenPods();
      unsubBusyPods();
      unsubMyPods();
      unsubGiven();
      unsubReceived();
      unsubRouteFares();
    };
  }, [authReady, firebaseUser, captureSnapshotError]);

  const student: StudentSession | null = useMemo(() => {
    if (!firebaseUser || !publicProfile) return null;
    return {
      studentId: firebaseUser.uid,
      rollNo: publicProfile.rollNo,
      displayName: publicProfile.displayName,
      email: firebaseUser.email ?? '',
      ...(privateContact ? { contact: privateContact } : {}),
      ratingSummary: computeSummary(publicProfile.ratingSum, publicProfile.ratingCount),
    };
  }, [firebaseUser, publicProfile, privateContact]);

  // Identify current user's active pod ID for private dispatch secrets listener
  const myActivePod = useMemo(() => {
    if (!firebaseUser) return null;
    const myPods = Object.values(myPodsMap);
    return (
      myPods.find(
        (p) =>
          p.status !== 'CANCELLED' &&
          p.status !== 'COMPLETED' &&
          Array.isArray(p.memberUids) &&
          p.memberUids.includes(firebaseUser.uid)
      ) ?? null
    );
  }, [firebaseUser, myPodsMap]);

  const myActivePodId = myActivePod?.id ?? null;
  const secretListenPodId =
    myActivePodId &&
    confirmedSecretPodIds[myActivePodId] &&
    !suppressedSecretPodIds[myActivePodId]
      ? myActivePodId
      : null;

  // Reset retry state when active pod changes
  useEffect(() => {
    setSecretsRetryAttempt(0);
    if (!myActivePodId) {
      setActiveSecrets(null);
    }
  }, [myActivePodId, secretListenPodId]);

  // 4. Member-only dispatch secrets listener (server-confirmed membership only + race-safe recovery)
  useEffect(() => {
    if (!authReady || !firebaseUser || !firebaseUser.emailVerified || !secretListenPodId) {
      return;
    }

    let cancelled = false;
    let retryTimer: number | null = null;
    const uid = firebaseUser.uid;
    const podId = secretListenPodId;
    const secretsPath = `pods/${podId}/secrets/dispatch`;
    const attempt = secretsRetryAttempt;

    const unsub = onSnapshot(
      doc(db, 'pods', podId, 'secrets', 'dispatch'),
      (snap) => {
        if (cancelled) return;
        if (snap.exists()) {
          setActiveSecrets(snap.data() as FirestoreDispatchSecretsDoc);
        } else {
          setActiveSecrets(null);
        }
      },
      (err) => {
        if (cancelled) return;
        if (leavingPodIdsRef.current.has(podId)) {
          setActiveSecrets(null);
          return;
        }
        if (isPermissionDeniedError(err)) {
          setActiveSecrets(null);
          void (async () => {
            try {
              const podSnap = await getDocFromServer(doc(db, 'pods', podId)).catch(() =>
                getDoc(doc(db, 'pods', podId))
              );
              if (cancelled || leavingPodIdsRef.current.has(podId)) return;

              const podData = podSnap.exists() ? (podSnap.data() as FirestorePodDoc) : null;
              const isConfirmedActiveMember =
                Boolean(podData) &&
                podData!.status !== 'CANCELLED' &&
                podData!.status !== 'COMPLETED' &&
                Array.isArray(podData!.memberUids) &&
                podData!.memberUids.includes(uid);

              if (!isConfirmedActiveMember) {
                // Membership ended on server (e.g. leavePod / completed / cancelled race); detach cleanly
                setConfirmedSecretPodIds((prev) => {
                  if (!prev[podId]) return prev;
                  const next = { ...prev };
                  delete next[podId];
                  return next;
                });
                setMyPodsMap((prev) => {
                  if (!prev[podId]) return prev;
                  const next = { ...prev };
                  delete next[podId];
                  return next;
                });
                return;
              }

              if (attempt < 3) {
                retryTimer = window.setTimeout(() => {
                  if (!cancelled) {
                    setSecretsRetryAttempt((prev) => prev + 1);
                  }
                }, 350 * (attempt + 1));
                return;
              }
            } catch {
              // Fall through to structured error reporting if server check itself fails
            }
            if (!cancelled) {
              captureSnapshotError(err, OperationType.GET, secretsPath);
            }
          })();
          return;
        }
        captureSnapshotError(err, OperationType.GET, secretsPath);
      }
    );

    return () => {
      cancelled = true;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
      unsub();
    };
  }, [authReady, firebaseUser, secretListenPodId, secretsRetryAttempt, captureSnapshotError]);

  const secretsRef = useRef<FirestoreDispatchSecretsDoc | null>(null);
  secretsRef.current = activeSecrets;

  // Assemble unified AppStateSnapshot for existing views
  const snapshot: AppStateSnapshot = useMemo(() => {
    const now = Date.now();
    const mergedPodsMap: Record<string, FirestorePodDoc> = {
      ...busyPodsMap,
      ...openPodsMap,
      ...myPodsMap,
    };

    const allRatings = Object.values({
      ...givenRatingsMap,
      ...receivedRatingsMap,
    });

    const pods: RidePod[] = Object.values(mergedPodsMap)
      .filter((p) => {
        if (p.status === 'CANCELLED') return false;
        if (p.status === 'OPEN' && now > p.slotTimestamp + POD_GRACE_AFTER_SLOT_MS) return false;
        return true;
      })
      .sort((a, b) => {
        if (a.mode !== b.mode) return a.mode === 'NOW' ? -1 : 1;
        return a.slotTimestamp - b.slotTimestamp;
      })
      .map((p) => docToRidePod(p, activeSecrets, allRatings, now));

    return {
      serverTime: now,
      campusDomainHint: null,
      freeNowQueue,
      pods,
      routeFares,
    };
  }, [openPodsMap, busyPodsMap, myPodsMap, activeSecrets, givenRatingsMap, receivedRatingsMap, freeNowQueue, routeFares]);

  // Actions
  const signInWithGoogle = useCallback(async () => {
    setError(null);
    const cred = await signInWithPopup(auth, googleProvider);
    const snap = await getDoc(doc(db, 'students', cred.user.uid));
    return {
      user: cred.user,
      hasProfile: snap.exists(),
    };
  }, []);

  const saveStudentProfile = useCallback(
    async (input: SaveProfileInput): Promise<StudentSession> => {
      setError(null);
      const user = auth.currentUser;
      if (!user) {
        throw new Error('Sign in with Google first.');
      }

      const { rollNo, displayName, contact } = validateProfileInput(input);
      const uid = user.uid;
      const publicRef = doc(db, 'students', uid);
      const privateRef = doc(db, 'students', uid, 'private', 'info');

      try {
        const existingSnap = await getDoc(publicRef);
        const batch = writeBatch(db);
        if (existingSnap.exists()) {
          batch.update(publicRef, {
            rollNo,
            displayName,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(publicRef, {
            uid,
            rollNo,
            displayName,
            ratingSum: 0,
            ratingCount: 0,
            lastRatingId: '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        batch.set(privateRef, {
          uid,
          email: user.email ?? '',
          contact,
          updatedAt: serverTimestamp(),
        });

        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `students/${uid}`);
      }

      const existingData = publicProfile;
      return {
        studentId: uid,
        rollNo,
        displayName,
        email: user.email ?? '',
        ...(contact ? { contact } : {}),
        ratingSummary: existingData
          ? computeSummary(existingData.ratingSum, existingData.ratingCount)
          : { average: 0, count: 0 },
      };
    },
    [publicProfile]
  );

  const signOut = useCallback(async () => {
    setError(null);
    await firebaseSignOut(auth);
  }, []);

  const requireVerifiedStudent = useCallback((): StudentSession => {
    if (!student) {
      const msg = 'Verify your Google account and Student ID first.';
      setError(msg);
      throw new Error(msg);
    }
    return student;
  }, [student]);

  const assertNoOtherActivePod = useCallback(
    (targetPodId?: string) => {
      if (myActivePod && myActivePod.id !== targetPodId) {
        const msg = `You are already in active pod ${myActivePod.code}. Leave or complete it before switching.`;
        setError(msg);
        throw new DispatchError('ALREADY_IN_POD', msg);
      }
    },
    [myActivePod]
  );

  const joinPod = useCallback(
    async (podId: string): Promise<{ pod: RidePod }> => {
      setError(null);
      const current = requireVerifiedStudent();
      assertNoOtherActivePod(podId);

      const podRef = doc(db, 'pods', podId);
      const secretsDocRef = doc(db, 'pods', podId, 'secrets', 'dispatch');
      const queueDocRef = doc(db, 'freeNowQueue', current.studentId);

      try {
        const joinedPod = await runTransaction(db, async (tx) => {
          const podSnap = await tx.get(podRef);
          if (!podSnap.exists()) {
            throw new DispatchError('POD_NOT_FOUND', 'Ride pod not found.');
          }
          const d = podSnap.data() as FirestorePodDoc;

          const queueSnap = await tx.get(queueDocRef);

          const newMember: FirestorePodMember = {
            uid: current.studentId,
            rollNo: current.rollNo,
            displayName: current.displayName,
            role: 'RIDER',
            joinedAt: Date.now(),
            ratingAverage: current.ratingSummary?.average ?? 0,
            ratingCount: current.ratingSummary?.count ?? 0,
          };

          const { alreadyMember, nextMembers, nextStatus } = computeJoinPodMembers(
            d.members,
            d.capacity,
            d.status,
            current.studentId,
            newMember
          );

          if (alreadyMember) {
            return docToRidePod(d, secretsRef.current, []);
          }

          const nextUids = nextMembers.map((m) => m.uid);
          tx.update(podRef, {
            memberUids: nextUids,
            members: nextMembers,
            status: nextStatus,
            updatedAt: serverTimestamp(),
          });

          if (current.contact) {
            tx.update(secretsDocRef, {
              [`memberContacts.${current.studentId}`]: current.contact,
              updatedAt: serverTimestamp(),
            });
          }

          if (queueSnap.exists()) {
            tx.delete(queueDocRef);
          }

          return docToRidePod(
            {
              ...d,
              memberUids: nextUids,
              members: nextMembers,
              status: nextStatus,
            },
            secretsRef.current,
            []
          );
        });

        return { pod: joinedPod };
      } catch (err) {
        if (err instanceof DispatchError) {
          setError(err.message);
          throw err;
        }
        handleFirestoreError(err, OperationType.WRITE, `pods/${podId}`);
      }
    },
    [requireVerifiedStudent, assertNoOtherActivePod]
  );

  const createPod = useCallback(
    async (input: PodCreateInput): Promise<{ pod: RidePod }> => {
      setError(null);
      const current = requireVerifiedStudent();
      assertNoOtherActivePod();

      const now = Date.now();
      let slotDate = formatTodayDate(now);
      let slotTime = formatHHMM(now);
      let slotTimestamp = now;

      if (input.mode === 'SLOT') {
        slotDate = input.slotDate || formatTodayDate(now);
        slotTime = input.slotTime;
        const parsed = parseSlotTimestamp(slotDate, slotTime);
        if (!parsed) {
          const msg = 'Provide a valid slot date (YYYY-MM-DD) and time (HH:MM).';
          setError(msg);
          throw new DispatchError('INVALID_SLOT', msg);
        }
        if (parsed < now - 10 * 60 * 1000) {
          const msg = 'Scheduled time slot cannot be in the past.';
          setError(msg);
          throw new DispatchError('PAST_SLOT', msg);
        }
        slotTimestamp = parsed;
      }

      validateRoutePoints(input.pickupPoint, input.dropPoint);
      const effectiveDirection = deriveRouteDirection(input.pickupPoint, input.dropPoint);

      const spec = VEHICLE_SPECS[input.vehicleType];
      const estimatedFare = validateEstimatedFare(input.estimatedFare, input.vehicleType);

      const podId = crypto.randomUUID();
      const code = generatePodCode();
      const meetupPin = generatePin();
      const memberSummary: FirestorePodMember = {
        uid: current.studentId,
        rollNo: current.rollNo,
        displayName: current.displayName,
        role: 'HOST',
        joinedAt: now,
        ratingAverage: current.ratingSummary?.average ?? 0,
        ratingCount: current.ratingSummary?.count ?? 0,
      };

      const queueRef = doc(db, 'freeNowQueue', current.studentId);
      try {
        const queueSnap = await getDoc(queueRef);
        const batch = writeBatch(db);
        batch.set(doc(db, 'pods', podId), {
          id: podId,
          code,
          mode: input.mode,
          direction: effectiveDirection,
          pickupPoint: input.pickupPoint,
          dropPoint: input.dropPoint,
          vehicleType: input.vehicleType,
          capacity: spec.capacity,
          slotDate,
          slotTime,
          slotTimestamp: Math.round(slotTimestamp),
          estimatedFare: Math.round(estimatedFare),
          status: 'OPEN',
          hostUid: current.studentId,
          memberUids: [current.studentId],
          members: [memberSummary],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'pods', podId, 'secrets', 'dispatch'), {
          podId,
          meetupPin,
          booking: null,
          memberContacts: current.contact ? { [current.studentId]: current.contact } : {},
          messages: [],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        if (queueSnap.exists()) {
          batch.delete(queueRef);
        }
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `pods/${podId}`);
      }

      setActiveSecrets({
        podId,
        meetupPin,
        booking: null,
        memberContacts: current.contact ? { [current.studentId]: current.contact } : {},
        messages: [],
      });

      const createdPod: RidePod = {
        id: podId,
        code,
        mode: input.mode,
        direction: effectiveDirection,
        pickupPoint: input.pickupPoint,
        dropPoint: input.dropPoint,
        vehicleType: input.vehicleType,
        capacity: spec.capacity,
        slotDate,
        slotTime,
        slotTimestamp,
        estimatedFare,
        status: 'OPEN',
        meetupPin,
        members: [
          {
            studentId: current.studentId,
            rollNo: current.rollNo,
            displayName: current.displayName,
            role: 'HOST',
            joinedAt: now,
            ...(current.contact ? { contact: current.contact } : {}),
            ratingSummary: current.ratingSummary,
          },
        ],
        booking: null,
        messages: [],
        ratings: [],
        createdAt: now,
        updatedAt: now,
      };

      return { pod: createdPod };
    },
    [requireVerifiedStudent, assertNoOtherActivePod]
  );

  // Race-safe auto-match helper: tries top live candidates & falls back to creating a pod if seats fill mid-flight
  const matchOrCreateWithRetry = useCallback(
    async (params: {
      studentId: string;
      mode: PodMode;
      direction: Direction;
      pickupPoint: string;
      dropPoint: string;
      vehiclePref: VehiclePreference;
      targetTimestamp: number;
      createInput: PodCreateInput;
    }): Promise<{ action: 'JOINED' | 'CREATED'; pod: RidePod }> => {
      const excluded = new Set<string>();
      let pool: readonly RidePod[] = snapshot.pods;

      for (let attempt = 0; attempt < 3; attempt++) {
        const candidate = findBestMatchingPod(pool, {
          studentId: params.studentId,
          mode: params.mode,
          direction: params.direction,
          pickupPoint: params.pickupPoint,
          dropPoint: params.dropPoint,
          vehiclePref: params.vehiclePref,
          targetTimestamp: params.targetTimestamp,
          excludePodIds: excluded,
        });

        if (!candidate) break;

        try {
          const joined = await joinPod(candidate.id);
          return { action: 'JOINED', pod: joined.pod };
        } catch (err) {
          if (
            err instanceof DispatchError &&
            (err.code === 'POD_FULL_OR_LOCKED' || err.code === 'POD_NOT_FOUND')
          ) {
            excluded.add(candidate.id);
            setError(null);
            // Fetch live open pods for this route on retry to overcome stale local cache under 1,100-user concurrency
            try {
              const liveSnap = await getDocs(
                query(
                  collection(db, 'pods'),
                  where('pickupPoint', '==', params.pickupPoint),
                  limit(60)
                )
              );
              const now = Date.now();
              pool = liveSnap.docs
                .map((d) => docToRidePod(d.data() as FirestorePodDoc, null, [], now))
                .filter((p) => p.status === 'OPEN' && now <= p.slotTimestamp + POD_GRACE_AFTER_SLOT_MS);
            } catch {
              // Keep filtering local pool with excluded set
            }
            continue;
          }
          throw err;
        }
      }

      const created = await createPod(params.createInput);
      return { action: 'CREATED', pod: created.pod };
    },
    [snapshot.pods, joinPod, createPod]
  );

  const markFreeNow = useCallback(
    async (input: AvailabilityInput): Promise<{ action: string; pod?: RidePod }> => {
      setError(null);
      const current = requireVerifiedStudent();
      assertNoOtherActivePod();

      validateRoutePoints(input.pickupPoint, input.dropPoint);
      const effectiveDirection = deriveRouteDirection(input.pickupPoint, input.dropPoint);

      const now = Date.now();
      if (input.autoMatch) {
        const targetVehicle: VehicleType =
          input.vehiclePref === 'MINI_CAB' ? 'MINI_CAB' : 'RAPIDO_AUTO';

        const res = await matchOrCreateWithRetry({
          studentId: current.studentId,
          mode: 'NOW',
          direction: effectiveDirection,
          pickupPoint: input.pickupPoint,
          dropPoint: input.dropPoint,
          vehiclePref: input.vehiclePref,
          targetTimestamp: now,
          createInput: {
            mode: 'NOW',
            direction: effectiveDirection,
            pickupPoint: input.pickupPoint,
            dropPoint: input.dropPoint,
            vehicleType: targetVehicle,
            slotDate: formatTodayDate(now),
            slotTime: formatHHMM(now),
            estimatedFare: input.estimatedFare,
          },
        });

        return {
          action: res.action === 'JOINED' ? 'JOINED_POD' : 'CREATED_POD',
          pod: res.pod,
        };
      }

      const entryRef = doc(db, 'freeNowQueue', current.studentId);
      try {
        const existing = await getDoc(entryRef);
        const batch = writeBatch(db);
        const payload = {
          uid: current.studentId,
          rollNo: current.rollNo,
          displayName: current.displayName,
          direction: effectiveDirection,
          pickupPoint: input.pickupPoint,
          dropPoint: input.dropPoint,
          vehiclePref: input.vehiclePref,
          note: input.note.trim().slice(0, 60),
          ratingAverage: current.ratingSummary?.average ?? 0,
          ratingCount: Math.round(current.ratingSummary?.count ?? 0),
          active: true,
          bundledPodId: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          expiresAt: Math.round(now + FREE_NOW_TTL_MS),
        };
        if (existing.exists()) {
          batch.update(entryRef, payload);
        } else {
          batch.set(entryRef, payload);
        }
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `freeNowQueue/${current.studentId}`);
      }

      return { action: 'QUEUED_FREE_NOW' };
    },
    [requireVerifiedStudent, assertNoOtherActivePod, matchOrCreateWithRetry]
  );

  const clearFreeNow = useCallback(async () => {
    setError(null);
    const current = requireVerifiedStudent();
    try {
      await deleteDoc(doc(db, 'freeNowQueue', current.studentId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `freeNowQueue/${current.studentId}`);
    }
    return { ok: true };
  }, [requireVerifiedStudent]);

  const autoMatchPod = useCallback(
    async (input: PodCreateInput): Promise<{ action: 'JOINED' | 'CREATED'; pod: RidePod }> => {
      setError(null);
      const current = requireVerifiedStudent();
      assertNoOtherActivePod();

      validateRoutePoints(input.pickupPoint, input.dropPoint);
      const effectiveDirection = deriveRouteDirection(input.pickupPoint, input.dropPoint);

      const now = Date.now();
      let targetTimestamp = now;

      if (input.mode === 'SLOT') {
        const parsed = parseSlotTimestamp(input.slotDate, input.slotTime);
        if (!parsed) {
          const msg = 'Provide a valid slot date and HH:MM time.';
          setError(msg);
          throw new DispatchError('INVALID_SLOT', msg);
        }
        if (parsed < now - 10 * 60 * 1000) {
          const msg = 'Scheduled time slot cannot be in the past.';
          setError(msg);
          throw new DispatchError('PAST_SLOT', msg);
        }
        targetTimestamp = parsed;
      }

      return matchOrCreateWithRetry({
        studentId: current.studentId,
        mode: input.mode,
        direction: effectiveDirection,
        pickupPoint: input.pickupPoint,
        dropPoint: input.dropPoint,
        vehiclePref: input.vehicleType,
        targetTimestamp,
        createInput: {
          ...input,
          direction: effectiveDirection,
        },
      });
    },
    [requireVerifiedStudent, assertNoOtherActivePod, matchOrCreateWithRetry]
  );

  const bundleWithStudent = useCallback(
    async (entryUid: string): Promise<{ pod: RidePod }> => {
      setError(null);
      const current = requireVerifiedStudent();
      assertNoOtherActivePod();

      if (entryUid === current.studentId) {
        const msg = 'Cannot bundle with yourself. Use Free Now & Auto-Match instead.';
        setError(msg);
        throw new DispatchError('SELF_BUNDLE', msg);
      }

      const targetRef = doc(db, 'freeNowQueue', entryUid);
      const selfQueueRef = doc(db, 'freeNowQueue', current.studentId);
      const now = Date.now();
      const podId = crypto.randomUUID();
      const code = generatePodCode();
      const meetupPin = generatePin();
      const slotDate = formatTodayDate(now);
      const slotTime = formatHHMM(now);

      try {
        const createdPod = await runTransaction(db, async (tx) => {
          const targetSnap = await tx.get(targetRef);
          if (!targetSnap.exists()) {
            throw new DispatchError(
              'QUEUE_ENTRY_GONE',
              'Student is no longer in the Free Now queue.'
            );
          }
          const targetDoc = targetSnap.data() as FirestoreFreeNowDoc;
          if (!targetDoc.active || targetDoc.expiresAt <= Date.now()) {
            throw new DispatchError(
              'QUEUE_ENTRY_CLAIMED',
              'Student was just matched into another pod.'
            );
          }

          const selfSnap = await tx.get(selfQueueRef);

          const vehicleType: VehicleType =
            targetDoc.vehiclePref === 'MINI_CAB' ? 'MINI_CAB' : 'RAPIDO_AUTO';
          const spec = VEHICLE_SPECS[vehicleType];

          const members: FirestorePodMember[] = [
            {
              uid: current.studentId,
              rollNo: current.rollNo,
              displayName: current.displayName,
              role: 'HOST',
              joinedAt: now,
              ratingAverage: current.ratingSummary?.average ?? 0,
              ratingCount: current.ratingSummary?.count ?? 0,
            },
            {
              uid: targetDoc.uid,
              rollNo: targetDoc.rollNo,
              displayName: targetDoc.displayName,
              role: 'RIDER',
              joinedAt: now,
              ratingAverage: targetDoc.ratingAverage ?? 0,
              ratingCount: targetDoc.ratingCount ?? 0,
            },
          ];

          tx.set(doc(db, 'pods', podId), {
            id: podId,
            code,
            mode: 'NOW',
            direction: targetDoc.direction,
            pickupPoint: targetDoc.pickupPoint,
            dropPoint: targetDoc.dropPoint,
            vehicleType,
            capacity: spec.capacity,
            slotDate,
            slotTime,
            slotTimestamp: Math.round(now),
            estimatedFare: spec.defaultFare,
            status: 'OPEN',
            hostUid: current.studentId,
            memberUids: [current.studentId, targetDoc.uid],
            members,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          tx.set(doc(db, 'pods', podId, 'secrets', 'dispatch'), {
            podId,
            meetupPin,
            booking: null,
            memberContacts: current.contact ? { [current.studentId]: current.contact } : {},
            messages: [],
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          tx.update(targetRef, {
            active: false,
            bundledPodId: podId,
            updatedAt: serverTimestamp(),
          });

          if (selfSnap.exists()) {
            tx.delete(selfQueueRef);
          }

          return {
            id: podId,
            code,
            mode: 'NOW' as const,
            direction: targetDoc.direction,
            pickupPoint: targetDoc.pickupPoint,
            dropPoint: targetDoc.dropPoint,
            vehicleType,
            capacity: spec.capacity,
            slotDate,
            slotTime,
            slotTimestamp: now,
            estimatedFare: spec.defaultFare,
            status: 'OPEN' as const,
            meetupPin,
            members: members.map((m) => ({
              studentId: m.uid,
              rollNo: m.rollNo,
              displayName: m.displayName,
              role: m.role,
              joinedAt: m.joinedAt,
              ratingSummary: { average: m.ratingAverage, count: m.ratingCount },
            })),
            booking: null,
            messages: [],
            ratings: [],
            createdAt: now,
            updatedAt: now,
          } satisfies RidePod;
        });

        setActiveSecrets({
          podId,
          meetupPin,
          booking: null,
          memberContacts: current.contact ? { [current.studentId]: current.contact } : {},
          messages: [],
        });

        return { pod: createdPod };
      } catch (err) {
        if (err instanceof DispatchError) {
          setError(err.message);
          throw err;
        }
        handleFirestoreError(err, OperationType.WRITE, `pods/${podId}`);
      }
    },
    [requireVerifiedStudent, assertNoOtherActivePod]
  );

  const leavePod = useCallback(
    async (podId: string) => {
      setError(null);
      const current = requireVerifiedStudent();
      const podRef = doc(db, 'pods', podId);
      const secretsDocRef = doc(db, 'pods', podId, 'secrets', 'dispatch');

      // Tear down the secrets listener BEFORE removing uid from memberUids so Firestore never emits permission-denied on the active watch stream
      leavingPodIdsRef.current.add(podId);
      setSuppressedSecretPodIds((prev) => ({ ...prev, [podId]: true }));
      setActiveSecrets((prev) => (prev?.podId === podId ? null : prev));

      try {
        await runTransaction(db, async (tx) => {
          const podSnap = await tx.get(podRef);
          if (!podSnap.exists()) {
            throw new DispatchError('POD_NOT_FOUND', 'Ride pod not found.');
          }
          const d = podSnap.data() as FirestorePodDoc;
          if (!d.memberUids.includes(current.studentId)) {
            return;
          }
          const secretsSnap = await tx.get(secretsDocRef);

          const clientMembers: PodMember[] = d.members.map((m) => ({
            studentId: m.uid,
            rollNo: m.rollNo,
            displayName: m.displayName,
            role: m.role,
            joinedAt: m.joinedAt,
            ratingSummary: { average: m.ratingAverage, count: m.ratingCount },
          }));

          const { remaining, nextHostUid, nextStatus } = computeLeavePodState(
            clientMembers,
            d.capacity,
            d.status,
            current.studentId
          );

          const promoted: FirestorePodMember[] = remaining.map((m) => ({
            uid: m.studentId,
            rollNo: m.rollNo,
            displayName: m.displayName,
            role: m.role,
            joinedAt: m.joinedAt,
            ratingAverage: m.ratingSummary?.average ?? 0,
            ratingCount: m.ratingSummary?.count ?? 0,
          }));

          if (secretsSnap.exists()) {
            const sData = secretsSnap.data() as FirestoreDispatchSecretsDoc;
            if (sData.memberContacts && sData.memberContacts[current.studentId] !== undefined) {
              tx.update(secretsDocRef, {
                [`memberContacts.${current.studentId}`]: deleteField(),
                updatedAt: serverTimestamp(),
              });
            }
          }

          tx.update(podRef, {
            memberUids: promoted.map((m) => m.uid),
            members: promoted,
            hostUid: nextHostUid,
            status: nextStatus,
            updatedAt: serverTimestamp(),
          });
        });
      } catch (err) {
        leavingPodIdsRef.current.delete(podId);
        setSuppressedSecretPodIds((prev) => {
          if (!prev[podId]) return prev;
          const next = { ...prev };
          delete next[podId];
          return next;
        });
        if (err instanceof DispatchError) {
          setError(err.message);
          throw err;
        }
        handleFirestoreError(err, OperationType.UPDATE, `pods/${podId}`);
      }
      return { ok: true };
    },
    [requireVerifiedStudent]
  );

  const lockPod = useCallback(
    async (podId: string) => {
      setError(null);
      const current = requireVerifiedStudent();
      const podRef = doc(db, 'pods', podId);

      try {
        const updatedPod = await runTransaction(db, async (tx) => {
          const podSnap = await tx.get(podRef);
          if (!podSnap.exists()) {
            throw new DispatchError('POD_NOT_FOUND', 'Ride pod not found.');
          }
          const d = podSnap.data() as FirestorePodDoc;
          if (d.hostUid !== current.studentId) {
            throw new DispatchError('NOT_HOST', 'Only the pod host can lock seats early.');
          }
          if (d.members.length < 2) {
            throw new DispatchError(
              'MIN_RIDERS',
              'At least 2 students are required to lock a rideshare pod.'
            );
          }
          if (d.status !== 'OPEN') {
            return docToRidePod(d, secretsRef.current, []);
          }

          tx.update(podRef, {
            status: 'READY_TO_BOOK',
            updatedAt: serverTimestamp(),
          });
          return docToRidePod({ ...d, status: 'READY_TO_BOOK' }, secretsRef.current, []);
        });

        return { pod: updatedPod };
      } catch (err) {
        if (err instanceof DispatchError) {
          setError(err.message);
          throw err;
        }
        handleFirestoreError(err, OperationType.UPDATE, `pods/${podId}`);
      }
    },
    [requireVerifiedStudent]
  );

  const bookPod = useCallback(
    async (podId: string, input: BookPodInput) => {
      setError(null);
      const current = requireVerifiedStudent();
      const podRef = doc(db, 'pods', podId);
      const secretsDocRef = doc(db, 'pods', podId, 'secrets', 'dispatch');

      try {
        const bookedPod = await runTransaction(db, async (tx) => {
          const podSnap = await tx.get(podRef);
          if (!podSnap.exists()) {
            throw new DispatchError('POD_NOT_FOUND', 'Ride pod not found.');
          }
          const d = podSnap.data() as FirestorePodDoc;
          if (d.members.length < 2) {
            throw new DispatchError(
              'MIN_RIDERS',
              'At least 2 students are required before booking.'
            );
          }
          if (d.status !== 'OPEN' && d.status !== 'READY_TO_BOOK') {
            throw new DispatchError(
              'ALREADY_BOOKED',
              'Booking was already published for this pod.'
            );
          }

          const secretsSnap = await tx.get(secretsDocRef);
          if (secretsSnap.exists()) {
            const sData = secretsSnap.data() as FirestoreDispatchSecretsDoc;
            if (sData.booking) {
              throw new DispatchError(
                'ALREADY_BOOKED',
                `Booking already confirmed by ${sData.booking.bookedByRollNo}.`
              );
            }
          }

          const routeId = getRouteFareId(d.pickupPoint, d.dropPoint, d.vehicleType);
          const routeFareRef = doc(db, 'routeFares', routeId);
          const routeFareSnap = await tx.get(routeFareRef);

          const valid = validateBookingInput(input, d.estimatedFare);

          tx.update(podRef, {
            status: 'BOOKED',
            estimatedFare: valid.actualFare,
            updatedAt: serverTimestamp(),
          });
          tx.update(secretsDocRef, {
            booking: {
              provider: valid.provider,
              vehicleNumber: valid.vehicleNumber,
              bookingOtp: valid.bookingOtp,
              actualFare: valid.actualFare,
              bookedByUid: current.studentId,
              bookedByRollNo: current.rollNo,
              bookedAt: Date.now(),
            },
            updatedAt: serverTimestamp(),
          });

          if (routeFareSnap.exists()) {
            const existingFare = routeFareSnap.data() as FirestoreRouteFareDoc;
            tx.update(routeFareRef, {
              lastFare: Math.round(valid.actualFare),
              fareSum: Math.round((existingFare.fareSum ?? 0) + valid.actualFare),
              sampleCount: Math.round((existingFare.sampleCount ?? 0) + 1),
              lastPodId: podId,
              lastProvider: valid.provider,
              updatedAt: serverTimestamp(),
            });
          } else {
            tx.set(routeFareRef, {
              id: routeId,
              pickupPoint: d.pickupPoint,
              dropPoint: d.dropPoint,
              vehicleType: d.vehicleType,
              lastFare: Math.round(valid.actualFare),
              fareSum: Math.round(valid.actualFare),
              sampleCount: 1,
              lastPodId: podId,
              lastProvider: valid.provider,
              updatedAt: serverTimestamp(),
            });
          }

          return docToRidePod(
            { ...d, status: 'BOOKED', estimatedFare: valid.actualFare },
            secretsRef.current,
            []
          );
        });

        return { pod: bookedPod };
      } catch (err) {
        if (err instanceof DispatchError) {
          setError(err.message);
          throw err;
        }
        handleFirestoreError(err, OperationType.UPDATE, `pods/${podId}`);
      }
    },
    [requireVerifiedStudent]
  );

  const completePod = useCallback(
    async (podId: string, status: 'COMPLETED' | 'CANCELLED') => {
      setError(null);
      const current = requireVerifiedStudent();
      const podRef = doc(db, 'pods', podId);

      try {
        await runTransaction(db, async (tx) => {
          const podSnap = await tx.get(podRef);
          if (!podSnap.exists()) {
            throw new DispatchError('POD_NOT_FOUND', 'Ride pod not found.');
          }
          const d = podSnap.data() as FirestorePodDoc;
          if (d.hostUid !== current.studentId) {
            throw new DispatchError('NOT_HOST', 'Only the pod host can complete or cancel a ride.');
          }
          if (status === 'COMPLETED' && d.members.length < 2) {
            throw new DispatchError(
              'MIN_RIDERS',
              'At least 2 riders are required to complete a shared ride.'
            );
          }
          if (d.status === 'COMPLETED' || d.status === 'CANCELLED') {
            return;
          }

          tx.update(podRef, {
            status,
            updatedAt: serverTimestamp(),
          });
        });
      } catch (err) {
        if (err instanceof DispatchError) {
          setError(err.message);
          throw err;
        }
        handleFirestoreError(err, OperationType.UPDATE, `pods/${podId}`);
      }
      return { ok: true };
    },
    [requireVerifiedStudent]
  );

  const sendMessage = useCallback(
    async (podId: string, text: string) => {
      setError(null);
      const current = requireVerifiedStudent();
      const cleaned = sanitizeMessageText(text);
      const secretsDocRef = doc(db, 'pods', podId, 'secrets', 'dispatch');

      try {
        await runTransaction(db, async (tx) => {
          const secretsSnap = await tx.get(secretsDocRef);
          const prevMessages = secretsSnap.exists()
            ? ((secretsSnap.data() as FirestoreDispatchSecretsDoc).messages ?? [])
            : [];
          const nextMessages = [
            ...prevMessages,
            {
              id: crypto.randomUUID(),
              uid: current.studentId,
              rollNo: current.rollNo,
              displayName: current.displayName,
              text: cleaned,
              createdAt: Date.now(),
            },
          ].slice(-40);

          tx.update(secretsDocRef, {
            messages: nextMessages,
            updatedAt: serverTimestamp(),
          });
        });
      } catch (err) {
        if (err instanceof DispatchError) {
          setError(err.message);
          throw err;
        }
        handleFirestoreError(err, OperationType.UPDATE, `pods/${podId}/secrets/dispatch`);
      }
    },
    [requireVerifiedStudent]
  );

  const submitRating = useCallback(
    async (podId: string, input: { toStudentId: string; score: number; comment: string }) => {
      setError(null);
      const current = requireVerifiedStudent();
      const targetPod = snapshot.pods.find((p) => p.id === podId);
      if (!targetPod || targetPod.status !== 'COMPLETED') {
        const msg = 'Ratings can only be submitted after the ride is marked completed.';
        setError(msg);
        throw new DispatchError('POD_NOT_COMPLETED', msg);
      }
      const targetMember = targetPod.members.find((m) => m.studentId === input.toStudentId);
      if (!targetMember || targetMember.studentId === current.studentId) {
        const msg = 'Select a valid co-rider to rate.';
        setError(msg);
        throw new DispatchError('INVALID_TARGET', msg);
      }

      const { score, comment } = validateRatingInput(input);
      const ratingId = `${podId}_${current.studentId}_${targetMember.studentId}`;

      try {
        const batch = writeBatch(db);
        batch.set(doc(db, 'ratings', ratingId), {
          id: ratingId,
          podId,
          fromUid: current.studentId,
          fromRollNo: current.rollNo,
          toUid: targetMember.studentId,
          toRollNo: targetMember.rollNo,
          score,
          comment,
          createdAt: serverTimestamp(),
        });
        batch.update(doc(db, 'students', targetMember.studentId), {
          ratingSum: increment(score),
          ratingCount: increment(1),
          lastRatingId: ratingId,
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `ratings/${ratingId}`);
      }
    },
    [requireVerifiedStudent, snapshot.pods]
  );

  return {
    snapshot,
    loading,
    authReady,
    firebaseUser,
    needsProfile: Boolean(firebaseUser && profileLoaded && !publicProfile),
    student,
    wsConnected: authReady && Boolean(firebaseUser) && !fatalError,
    error,
    fatalError,
    clearError: () => setError(null),
    signInWithGoogle,
    saveStudentProfile,
    signOut,
    markFreeNow,
    clearFreeNow,
    createPod,
    autoMatchPod,
    bundleWithStudent,
    joinPod,
    leavePod,
    lockPod,
    bookPod,
    completePod,
    sendMessage,
    submitRating,
  };
}
