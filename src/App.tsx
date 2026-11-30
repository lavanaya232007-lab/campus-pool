import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { ActivePodView } from './components/ActivePodView.tsx';
import { AuthModal } from './components/AuthModal.tsx';
import { DispatchPanel } from './components/DispatchPanel.tsx';
import { FareMatrixView } from './components/FareMatrixView.tsx';
import { GitHubStarsBadge } from './components/GitHubStarsBadge.tsx';
import { GlassSurface } from './components/GlassSurface.tsx';
import { LiveBoardView } from './components/LiveBoardView.tsx';
import { LiveTimeCorner } from './components/LiveTimeCorner.tsx';
import { useRideDispatch } from './hooks/useRideDispatch.ts';
import { useSyncedTime } from './hooks/useSyncedTime.ts';
import type { PodMode } from './types.ts';

type ActiveTab = 'LIVE_BOARD' | 'TIME_SLOTS' | 'ACTIVE_POD' | 'FARE_MATRIX';

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

export default function App() {
  const {
    snapshot,
    loading,
    firebaseUser,
    needsProfile,
    student,
    wsConnected,
    error,
    fatalError,
    clearError,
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
  } = useRideDispatch();
  const { nowMs: syncedNowMs, synced: timeSynced } = useSyncedTime();

  if (fatalError) {
    throw fatalError;
  }

  const [activeTab, setActiveTab] = useState<ActiveTab>('LIVE_BOARD');
  const [dispatchMode, setDispatchMode] = useState<PodMode>('NOW');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  useEffect(() => {
    const onQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  useEffect(() => {
    if (needsProfile) {
      setAuthModalOpen(true);
    }
  }, [needsProfile]);

  const pendingActionRef = useRef<(() => Promise<void>) | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 3000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const requireAuth = useCallback((pendingAction?: () => Promise<void>) => {
    pendingActionRef.current = pendingAction ?? null;
    setAuthModalOpen(true);
  }, []);

  const activeFreeNow = useMemo(() => {
    if (!student) return null;
    return snapshot.freeNowQueue.find((e) => e.studentId === student.studentId) ?? null;
  }, [snapshot.freeNowQueue, student]);

  const myActivePod = useMemo(() => {
    if (!student) return null;
    return (
      snapshot.pods.find(
        (p) =>
          p.status !== 'CANCELLED' &&
          p.status !== 'COMPLETED' &&
          p.members.some((m) => m.studentId === student.studentId)
      ) ?? null
    );
  }, [snapshot.pods, student]);

  const pendingRatingPods = useMemo(() => {
    if (!student) return [];
    return snapshot.pods.filter((p) => {
      if (p.status !== 'COMPLETED') return false;
      const isMember = p.members.some((m) => m.studentId === student.studentId);
      if (!isMember) return false;
      const coRidersCount = p.members.filter((m) => m.studentId !== student.studentId).length;
      const givenCount = (p.ratings ?? []).filter((r) => r.fromStudentId === student.studentId).length;
      return givenCount < coRidersCount;
    });
  }, [snapshot.pods, student]);

  const myLiveRating = useMemo(() => {
    if (!student) return undefined;
    for (const pod of snapshot.pods) {
      const m = pod.members.find((member) => member.studentId === student.studentId);
      if (m?.ratingSummary) return m.ratingSummary;
    }
    const q = snapshot.freeNowQueue.find((entry) => entry.studentId === student.studentId);
    if (q?.ratingSummary) return q.ratingSummary;
    return student.ratingSummary;
  }, [snapshot.pods, snapshot.freeNowQueue, student]);

  const openPodsCount = useMemo(
    () => snapshot.pods.filter((p) => p.status === 'OPEN').length,
    [snapshot.pods]
  );

  const nextDeparture = useMemo(() => {
    const active = snapshot.pods.filter((p) => p.status === 'OPEN' || p.status === 'READY_TO_BOOK');
    if (active.length === 0) return 'None';
    if (active.some((p) => p.mode === 'NOW')) return 'NOW';
    return active[0].slotTime;
  }, [snapshot.pods]);

  const avgSplit = useMemo(() => {
    const active = snapshot.pods.filter((p) => p.status !== 'CANCELLED' && p.status !== 'COMPLETED');
    if (active.length === 0) return '₹30–45';
    const sum = active.reduce((acc, p) => acc + Math.ceil(p.estimatedFare / p.capacity), 0);
    return `₹${Math.round(sum / active.length)}`;
  }, [snapshot.pods]);

  const handleHeaderPrimaryAction = () => {
    if (!student) {
      requireAuth();
      return;
    }
    if (myActivePod) {
      setActiveTab('ACTIVE_POD');
      return;
    }
    setDispatchMode('NOW');
    setActiveTab('LIVE_BOARD');
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen text-[#141413]">
        {mapsQuotaExceeded && (
          <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
            <span>
              Google Maps Platform quota reached. If you are the app owner, visit{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-semibold text-amber-950 hover:text-amber-800"
              >
                maps developer site
              </a>{' '}
              for instructions to update your account.
            </span>
          </div>
        )}
        {/* Top Bar Contract: 3 Zones, Liquid Glass Single Row */}
        <header className="sticky top-0 z-40 border-b border-[rgba(20,20,19,0.085)]">
          <GlassSurface
            width="100%"
            height="auto"
            borderRadius={0}
            borderWidth={0.05}
            blur={10}
            displace={0.35}
            distortionScale={-85}
            redOffset={0}
            greenOffset={6}
            blueOffset={12}
            backgroundOpacity={0.72}
            saturation={1.25}
            className="gold-glass-nav"
            contentClassName="block p-0"
          >
            <div className="mx-auto flex max-w-[1360px] items-center justify-between gap-8 px-4 py-3.5 sm:px-8">
              {/* Zone 1: Wordmark Logo + Synced Live Time */}
              <div className="flex flex-col items-start gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveTab('LIVE_BOARD')}
                  aria-label="CampusPool Live Board"
                  className="relative block h-10 w-[104px] overflow-hidden shrink-0 rounded-[4px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#EA580C]"
                >
                  <img
                    src="/assets/aistudio/Black_and_White_Bold_Typographic_Music_Studio_Logo_3661d3d3.png"
                    alt="CampusPool"
                    className="pointer-events-none absolute top-1/2 left-1/2 h-[156px] w-[156px] max-w-none -translate-x-1/2 -translate-y-1/2 object-contain mix-blend-multiply select-none"
                  />
                </button>
                <LiveTimeCorner nowMs={syncedNowMs} synced={timeSynced} />
              </div>

              {/* Zone 2: 4 Single-line Navigation Links */}
              <nav className="hidden md:flex items-center gap-7 lg:gap-9 text-[15px] font-bold tracking-[-0.015em]">
                {(
                  [
                    { id: 'LIVE_BOARD', label: 'Live Board' },
                    { id: 'TIME_SLOTS', label: 'Time Slots' },
                    {
                      id: 'ACTIVE_POD',
                      label: myActivePod
                        ? `Active Pod (${myActivePod.members.length}/${myActivePod.capacity})`
                        : pendingRatingPods.length > 0
                          ? `Rate Ride (${pendingRatingPods.length})`
                          : 'Active Pod',
                    },
                    { id: 'FARE_MATRIX', label: 'Fare Matrix' },
                  ] as const
                ).map((item) => {
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveTab(item.id)}
                      className={`gold-nav-link relative py-2 whitespace-nowrap shrink-0 ${
                        isActive ? 'text-[#141413]' : 'text-[#3F3B37] hover:text-[#141413]'
                      }`}
                    >
                      {item.label}
                      {isActive && (
                        <motion.span
                          layoutId="nav-underline"
                          transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
                          className="absolute right-0 bottom-0 left-0 h-[2.5px] bg-[#EA580C]"
                        />
                      )}
                    </button>
                  );
                })}
              </nav>

              {/* Zone 3: GitHub Stars + Primary Action */}
              <div className="flex items-center gap-2.5 shrink-0">
                <GitHubStarsBadge />
                <button
                  type="button"
                  onClick={handleHeaderPrimaryAction}
                  className="gold-btn bg-[#141413] px-5 py-2.5 text-xs font-semibold text-[#FAF9F6] hover:bg-[#EA580C] whitespace-nowrap shrink-0"
                >
                  {!student
                    ? 'Verify Student ID'
                    : myActivePod
                      ? `Pod ${myActivePod.code}`
                      : 'Dispatch Ride'}
                </button>
              </div>
            </div>

            {/* Mobile Compact Nav */}
            <nav className="flex md:hidden items-center gap-5 overflow-x-auto border-t border-[rgba(20,20,19,0.08)] px-4 py-2.5 font-display text-sm font-bold tracking-[-0.01em]">
              {(
                [
                  { id: 'LIVE_BOARD', label: 'Live Board' },
                  { id: 'TIME_SLOTS', label: 'Time Slots' },
                  { id: 'ACTIVE_POD', label: 'Active Pod' },
                  { id: 'FARE_MATRIX', label: 'Fare Matrix' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`py-1 transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === item.id
                      ? 'text-[#EA580C] underline decoration-2 underline-offset-4'
                      : 'text-[#3F3B37]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>
          </GlassSurface>
        </header>

        <main className="mx-auto max-w-[1360px] px-4 py-8 sm:px-8">
          {/* 4-Column Operational Summary Strip */}
          <div className="gold-card enter-up grid grid-cols-2 overflow-hidden sm:grid-cols-4">
            <div className="border-b border-r border-[rgba(20,20,19,0.08)] px-5 py-4 sm:border-b-0">
              <div className="eyebrow">Open Pods</div>
              <div className="mt-1.5 font-mono text-2xl font-bold tracking-tight text-[#1E3A8A] tabular-nums">
                {openPodsCount}
              </div>
            </div>
            <div className="border-b border-[rgba(20,20,19,0.08)] px-5 py-4 sm:border-b-0 sm:border-r">
              <div className="eyebrow">Free Now Queue</div>
              <div className="mt-1.5 font-mono text-2xl font-bold tracking-tight text-[#EA580C] tabular-nums">
                {snapshot.freeNowQueue.length}
              </div>
            </div>
            <div className="border-r border-[rgba(20,20,19,0.08)] px-5 py-4">
              <div className="eyebrow">Next Departure</div>
              <div className="mt-1.5 font-mono text-2xl font-bold tracking-tight text-[#141413] tabular-nums">
                {nextDeparture}
              </div>
            </div>
            <div className="px-5 py-4">
              <div className="flex items-center justify-between gap-2">
                <span className="eyebrow">Est. Split / Seat</span>
                <span
                  className={`font-mono text-[10px] font-semibold tracking-wider uppercase ${
                    wsConnected ? 'text-[#047857]' : 'text-[#8A847C]'
                  }`}
                >
                  {wsConnected ? 'Live' : 'Standby'}
                </span>
              </div>
              <div className="mt-1.5 font-mono text-2xl font-bold tracking-tight text-[#047857] tabular-nums">
                {avgSplit}
              </div>
            </div>
          </div>

          {/* Animated Banners */}
          <AnimatePresence>
            {error && (
              <motion.div
                key="error-banner"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                role="alert"
                className="mt-5 flex items-center justify-between gap-4 rounded-[12px] border border-red-300 bg-red-50/90 px-5 py-3 text-xs font-medium text-red-800"
              >
                <span>{error}</span>
                <button
                  type="button"
                  onClick={clearError}
                  className="font-mono text-xs font-bold text-red-900 hover:underline whitespace-nowrap shrink-0"
                >
                  Dismiss
                </button>
              </motion.div>
            )}

            {toast && (
              <motion.div
                key="toast-banner"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                role="status"
                className="mt-5"
              >
                <GlassSurface
                  width="100%"
                  height="auto"
                  borderRadius={12}
                  distortionScale={-110}
                  displace={0.4}
                  backgroundOpacity={0.58}
                  saturation={1.2}
                  className="border border-emerald-300/80 bg-emerald-50/55"
                  contentClassName="justify-between gap-4 px-5 py-3 text-xs font-semibold text-emerald-900"
                >
                  <span>{toast}</span>
                  <button
                    type="button"
                    onClick={() => setToast(null)}
                    className="font-mono text-xs font-bold text-emerald-950 hover:underline whitespace-nowrap shrink-0"
                  >
                    Dismiss
                  </button>
                </GlassSurface>
              </motion.div>
            )}

            {myActivePod && activeTab !== 'ACTIVE_POD' && (
              <motion.div
                key="active-pod-banner"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                className="mt-5"
              >
                <GlassSurface
                  width="100%"
                  height="auto"
                  borderRadius={14}
                  distortionScale={-120}
                  displace={0.45}
                  backgroundOpacity={0.68}
                  saturation={1.2}
                  className="border border-[rgba(30,58,138,0.22)]"
                  contentClassName="flex-wrap justify-between gap-3 px-5 py-3.5 text-xs"
                >
                  <div>
                    <span className="font-mono font-bold text-[#141413]">{myActivePod.code}</span>
                    <span className="mx-2.5 text-[#8A847C]">·</span>
                    <span className="font-semibold text-[#1E3A8A]">
                      Active seat ({myActivePod.members.length}/{myActivePod.capacity})
                    </span>
                    {myActivePod.meetupPin && (
                      <>
                        <span className="mx-2.5 text-[#8A847C]">·</span>
                        <span className="font-mono font-bold text-[#141413]">
                          PIN {myActivePod.meetupPin}
                        </span>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('ACTIVE_POD')}
                    className="gold-btn bg-[#1E3A8A] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#172554] whitespace-nowrap shrink-0"
                  >
                    Open Active Pod
                  </button>
                </GlassSurface>
              </motion.div>
            )}

            {pendingRatingPods.length > 0 && activeTab !== 'ACTIVE_POD' && (
              <motion.div
                key="pending-rating-banner"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                className="mt-5"
              >
                <GlassSurface
                  width="100%"
                  height="auto"
                  borderRadius={14}
                  distortionScale={-110}
                  displace={0.4}
                  backgroundOpacity={0.58}
                  saturation={1.2}
                  className="border border-amber-300/80 bg-amber-50/55"
                  contentClassName="flex-wrap justify-between gap-3 px-5 py-3.5 text-xs"
                >
                  <div>
                    <span className="font-mono font-bold text-[#141413]">
                      {pendingRatingPods[0].code}
                    </span>
                    <span className="mx-2.5 text-amber-500">·</span>
                    <span className="font-semibold text-amber-950">
                      Ride completed. Rate your co-riders to update community trust.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('ACTIVE_POD')}
                    className="gold-btn bg-amber-400 px-4 py-1.5 text-xs font-bold text-[#141413] hover:bg-amber-500 whitespace-nowrap shrink-0"
                  >
                    Rate Co-Riders
                  </button>
                </GlassSurface>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Main 2-Column Operational Workspace */}
          <div className="mt-8 grid grid-cols-1 gap-7 lg:grid-cols-[360px_1fr] lg:items-start">
            <DispatchPanel
              student={student ? { ...student, ratingSummary: myLiveRating } : null}
              activeFreeNow={activeFreeNow}
              routeFares={snapshot.routeFares}
              pods={snapshot.pods}
              mode={dispatchMode}
              nowMs={syncedNowMs}
              onModeChange={(m) => {
                setDispatchMode(m);
                if (m === 'SLOT' && activeTab === 'FARE_MATRIX') {
                  setActiveTab('TIME_SLOTS');
                }
              }}
              onRequireAuth={requireAuth}
              onSignOut={async () => {
                await signOut();
                showToast('Signed out');
              }}
              onMarkFreeNow={async (input) => {
                const res = await markFreeNow(input);
                if (res.pod) {
                  setActiveTab('ACTIVE_POD');
                  showToast(`Matched into pod ${res.pod.code}`);
                } else {
                  setActiveTab('LIVE_BOARD');
                  showToast('Free Now broadcast active for 30 minutes');
                }
              }}
              onClearFreeNow={async () => {
                await clearFreeNow();
                showToast('Free Now status cleared');
              }}
              onAutoMatchSlot={async (input) => {
                const res = await autoMatchPod(input);
                setActiveTab('ACTIVE_POD');
                showToast(
                  res.action === 'JOINED'
                    ? `Joined slot pod ${res.pod.code}`
                    : `Opened slot pod ${res.pod.code}`
                );
              }}
              onCreateSlot={async (input) => {
                const res = await createPod(input);
                setActiveTab('ACTIVE_POD');
                showToast(`Created pod ${res.pod.code}`);
              }}
            />

            <div className="min-w-0">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={activeTab}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
                >
                  {activeTab === 'LIVE_BOARD' && (
                    <LiveBoardView
                      modeFilter="ALL"
                      pods={snapshot.pods}
                      freeNowQueue={snapshot.freeNowQueue}
                      student={student}
                      loading={loading}
                      nowMs={syncedNowMs}
                      onRequireAuth={requireAuth}
                      onJoinPod={async (podId) => {
                        const res = await joinPod(podId);
                        setActiveTab('ACTIVE_POD');
                        showToast(`Joined pod ${res.pod.code}`);
                      }}
                      onBundleStudent={async (entryId) => {
                        const res = await bundleWithStudent(entryId);
                        setActiveTab('ACTIVE_POD');
                        showToast(`Formed pod ${res.pod.code}`);
                      }}
                      onOpenActivePod={() => setActiveTab('ACTIVE_POD')}
                      onSwitchDispatchMode={(m) => setDispatchMode(m)}
                    />
                  )}

                  {activeTab === 'TIME_SLOTS' && (
                    <LiveBoardView
                      modeFilter="SLOT_ONLY"
                      pods={snapshot.pods}
                      freeNowQueue={snapshot.freeNowQueue}
                      student={student}
                      loading={loading}
                      nowMs={syncedNowMs}
                      onRequireAuth={requireAuth}
                      onJoinPod={async (podId) => {
                        const res = await joinPod(podId);
                        setActiveTab('ACTIVE_POD');
                        showToast(`Joined pod ${res.pod.code}`);
                      }}
                      onBundleStudent={async (entryId) => {
                        const res = await bundleWithStudent(entryId);
                        setActiveTab('ACTIVE_POD');
                        showToast(`Formed pod ${res.pod.code}`);
                      }}
                      onOpenActivePod={() => setActiveTab('ACTIVE_POD')}
                      onSwitchDispatchMode={(m) => setDispatchMode(m)}
                    />
                  )}

                  {activeTab === 'ACTIVE_POD' && (
                    <ActivePodView
                      pods={snapshot.pods}
                      routeFares={snapshot.routeFares}
                      student={student}
                      onRequireAuth={requireAuth}
                      onLeavePod={async (podId) => {
                        await leavePod(podId);
                        setActiveTab('LIVE_BOARD');
                        showToast('Left ride pod');
                      }}
                      onLockPod={async (podId) => {
                        await lockPod(podId);
                        showToast('Pod locked for booking');
                      }}
                      onBookPod={async (podId, input) => {
                        await bookPod(podId, input);
                        showToast('Booking details published to pod');
                      }}
                      onCompletePod={async (podId, status) => {
                        await completePod(podId, status);
                        if (status === 'CANCELLED') {
                          setActiveTab('LIVE_BOARD');
                          showToast('Ride pod cancelled');
                        } else {
                          setActiveTab('ACTIVE_POD');
                          showToast('Ride marked completed — rate your co-riders');
                        }
                      }}
                      onSendMessage={async (podId, text) => {
                        await sendMessage(podId, text);
                      }}
                      onSubmitRating={async (podId, input) => {
                        await submitRating(podId, input);
                        showToast('Co-rider feedback saved');
                      }}
                      onGoToBoard={() => setActiveTab('LIVE_BOARD')}
                    />
                  )}

                  {activeTab === 'FARE_MATRIX' && (
                    <FareMatrixView routeFares={snapshot.routeFares} pods={snapshot.pods} />
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </main>

        <AuthModal
          open={authModalOpen}
          firebaseUser={firebaseUser}
          student={student}
          onClose={() => {
            pendingActionRef.current = null;
            setAuthModalOpen(false);
          }}
          onGoogleSignIn={signInWithGoogle}
          onSaveProfile={async (input) => {
            const verified = await saveStudentProfile(input);
            showToast(`Verified as ${verified.rollNo}`);
            return verified;
          }}
          onCompleteAuth={async () => {
            const action = pendingActionRef.current;
            pendingActionRef.current = null;
            if (action) {
              void action().catch(() => {
                // Error state is already handled by useRideDispatch banner
              });
            }
          }}
          onSignOut={async () => {
            await signOut();
          }}
        />
      </div>
    </MotionConfig>
  );
}
