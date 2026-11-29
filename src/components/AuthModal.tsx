import { useEffect, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { User } from 'firebase/auth';
import { X } from 'lucide-react';
import firebaseConfig from '../../firebase-applet-config.json';
import type { StudentSession } from '../types.ts';

interface AuthModalProps {
  open: boolean;
  firebaseUser: User | null;
  student: StudentSession | null;
  onClose: () => void;
  onGoogleSignIn: () => Promise<{ user: User; hasProfile: boolean }>;
  onSaveProfile: (input: {
    rollNo: string;
    displayName: string;
    contact?: string;
  }) => Promise<StudentSession>;
  onCompleteAuth: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

function formatGoogleAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  const message = err instanceof Error ? err.message : 'Google sign-in failed.';

  if (code === 'auth/unauthorized-domain' || message.includes('auth/unauthorized-domain')) {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
    return `Domain "${host}" is not authorized for Firebase Google Sign-In. Add "${host}" in Firebase Console → Authentication → Settings → Authorized domains (project: ${firebaseConfig.projectId}).`;
  }
  if (code === 'auth/popup-blocked' || message.includes('auth/popup-blocked')) {
    return 'Sign-in popup was blocked by your browser. Allow popups for this site and try again.';
  }
  if (code === 'auth/popup-closed-by-user' || message.includes('auth/popup-closed-by-user')) {
    return 'Google sign-in popup was closed before completing authentication.';
  }
  return message;
}

export function AuthModal({
  open,
  firebaseUser,
  student,
  onClose,
  onGoogleSignIn,
  onSaveProfile,
  onCompleteAuth,
  onSignOut,
}: AuthModalProps) {
  const [rollNo, setRollNo] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [contact, setContact] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setLocalError(null);
      if (student) {
        setRollNo(student.rollNo);
        setDisplayName(student.displayName);
        setContact(student.contact ?? '');
      } else if (firebaseUser) {
        setDisplayName(firebaseUser.displayName?.slice(0, 40) ?? '');
      }
    }
  }, [open, firebaseUser, student]);

  const handleGoogleClick = async () => {
    setLocalError(null);
    setSubmitting(true);
    try {
      const res = await onGoogleSignIn();
      if (res.hasProfile) {
        onClose();
        await onCompleteAuth();
      } else {
        setDisplayName(res.user.displayName?.slice(0, 40) ?? '');
      }
    } catch (err) {
      setLocalError(formatGoogleAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleProfileSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setSubmitting(true);
    try {
      await onSaveProfile({
        rollNo: rollNo.trim(),
        displayName: displayName.trim(),
        contact: contact.trim() || undefined,
      });
      onClose();
      await onCompleteAuth();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not save student profile.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="auth-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="verify-heading"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            key="auth-dialog"
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 6 }}
            transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
            className="w-full max-w-md overflow-hidden rounded-[18px] border border-[rgba(20,20,19,0.12)] bg-[#FFFFFF] shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4 border-b border-[rgba(20,20,19,0.08)] bg-[#141413] px-7 py-5 text-[#FAF9F6]">
              <div>
                <div className="eyebrow text-[#A8A29E]">Campus Access</div>
                <h2
                  id="verify-heading"
                  className="mt-1 font-display text-xl font-bold tracking-[-0.03em] text-[#FAF9F6]"
                >
                  {firebaseUser ? 'Student Dispatch Profile' : 'Verify Student Identity'}
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[#D6D3D1]">
                  {firebaseUser
                    ? 'Link your campus Roll Number to join pods and view 4-digit gate PINs.'
                    : 'Sign in with Google to access live pods, gate meetup PINs, and co-rider ratings.'}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close verification dialog"
                className="gold-btn flex h-8 w-8 items-center justify-center border border-[#44403C] text-[#E7E5E4] hover:border-[#EA580C] hover:text-[#FAF9F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#EA580C]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {!firebaseUser ? (
              <div className="space-y-5 p-7">
                <div className="gold-panel-inset p-4 text-xs leading-relaxed text-[#57534E]">
                  Your verified Google account secures pod membership, isolates contact details to
                  matched co-riders, and persists your rideshare trust rating.
                </div>

                {localError && (
                  <div
                    role="alert"
                    className="rounded-[8px] border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
                  >
                    {localError}
                  </div>
                )}

                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="gold-btn border border-[rgba(20,20,19,0.16)] bg-white px-5 py-2.5 text-xs font-semibold text-[#141413] hover:border-[#141413] whitespace-nowrap shrink-0"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleGoogleClick}
                    className="gold-btn bg-[#EA580C] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#C2410C] disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {submitting ? 'Signing in...' : 'Continue with Google'}
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleProfileSubmit} className="space-y-4 p-7">
                <div className="gold-panel-inset flex items-center justify-between px-3.5 py-2.5 text-xs">
                  <span className="truncate font-mono text-[#57534E]">{firebaseUser.email}</span>
                  <button
                    type="button"
                    onClick={() => void onSignOut()}
                    className="font-semibold text-[#EA580C] hover:underline whitespace-nowrap shrink-0"
                  >
                    Switch
                  </button>
                </div>

                <div>
                  <label htmlFor="rollNo" className="block text-xs font-semibold text-[#141413]">
                    Student ID / Roll Number
                  </label>
                  <input
                    id="rollNo"
                    type="text"
                    required
                    autoFocus
                    minLength={3}
                    maxLength={24}
                    placeholder="CS24B041"
                    value={rollNo}
                    onChange={(e) => setRollNo(e.target.value)}
                    className="gold-input mt-1.5 w-full border bg-white px-3.5 py-2.5 font-mono text-sm text-[#141413] placeholder:text-[#8A847C]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="displayName"
                    className="block text-xs font-semibold text-[#141413]"
                  >
                    Name or Initials
                  </label>
                  <input
                    id="displayName"
                    type="text"
                    required
                    minLength={2}
                    maxLength={40}
                    placeholder="Aarav K."
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="gold-input mt-1.5 w-full border bg-white px-3.5 py-2.5 text-sm text-[#141413] placeholder:text-[#8A847C]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="contactNumber"
                    className="block text-xs font-semibold text-[#141413]"
                  >
                    Contact Phone (Optional · Visible only to matched pod riders)
                  </label>
                  <input
                    id="contactNumber"
                    type="tel"
                    maxLength={20}
                    placeholder="+91 98XXXXXX10"
                    value={contact}
                    onChange={(e) => setContact(e.target.value)}
                    className="gold-input mt-1.5 w-full border bg-white px-3.5 py-2.5 font-mono text-sm text-[#141413] placeholder:text-[#8A847C]"
                  />
                </div>

                {localError && (
                  <div
                    role="alert"
                    className="rounded-[8px] border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
                  >
                    {localError}
                  </div>
                )}

                <div className="flex items-center justify-end gap-3 border-t border-[rgba(20,20,19,0.08)] pt-4">
                  <button
                    type="button"
                    onClick={onClose}
                    className="gold-btn border border-[rgba(20,20,19,0.16)] bg-white px-5 py-2.5 text-xs font-semibold text-[#141413] hover:border-[#141413] whitespace-nowrap shrink-0"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="gold-btn bg-[#141413] px-5 py-2.5 text-xs font-semibold text-[#FAF9F6] hover:bg-[#EA580C] disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {submitting ? 'Saving...' : 'Save & Continue'}
                  </button>
                </div>
              </form>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
