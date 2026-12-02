import { useState } from 'react';
import { Lock, ShieldCheck, LogOut, AlertCircle, ArrowRight } from 'lucide-react';

interface SessionLockModalProps {
  email: string | null;
  onUnlock: (passcode: string) => Promise<boolean>;
  onLogout: () => void;
}

export default function SessionLockModal({ email, onUnlock, onLogout }: SessionLockModalProps) {
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = passcode.replace(/\D/g, '').slice(0, 4);
    if (cleaned.length !== 4) {
      setError('Please enter a 4-digit time passcode (e.g. 2326 or 0101).');
      return;
    }

    setVerifying(true);
    setError(null);
    try {
      const ok = await onUnlock(cleaned);
      if (!ok) {
        setError('Incorrect passcode. Enter the current 24-hour IST time (HHMM).');
      }
    } catch (err: any) {
      setError(err?.message || 'Verification failed. Please try again.');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FFF8EF] flex items-center justify-center p-4 antialiased font-sans">
      <div className="w-full max-w-md bg-white border border-[#F0E5DA] shadow-[0_20px_60px_-15px_rgba(37,51,74,0.12)] rounded-3xl p-7 sm:p-9 space-y-6 relative overflow-hidden">
        <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-[#FF7E67] via-[#FFB36B] to-[#FF6F56]" />

        <div className="text-center space-y-2">
          <div className="w-16 h-16 rounded-2xl bg-[#FFF1E7] border border-[#FFB36B]/40 flex items-center justify-center text-[#FF765E] mx-auto shadow-sm">
            <Lock className="w-8 h-8" />
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#E4F5EE] border border-[#45BFA8]/30 text-[#2D8A78] text-[11px] font-heading font-extrabold uppercase tracking-wider">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>1-Hour Session Check</span>
          </div>
          <h2 className="text-2xl font-heading font-extrabold text-[#25334A]">
            Verify Admin Identity
          </h2>
          <p className="text-xs text-[#687386] leading-relaxed">
            You have been logged in for over 1 hour as{' '}
            <span className="font-bold text-[#25334A]">{email || 'Admin'}</span>. Enter the 4-digit passcode to continue.
          </p>
        </div>

        {error && (
          <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-heading font-bold text-[#25334A] mb-1.5">
              Time Passcode (HHMM)
            </label>
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={passcode}
              onChange={(e) => {
                setPasscode(e.target.value.replace(/\D/g, '').slice(0, 4));
                if (error) setError(null);
              }}
              placeholder="••••"
              autoFocus
              className="w-full px-4 py-3.5 rounded-2xl bg-[#FFFDF9] border border-[#F0E5DA] text-center text-2xl font-mono font-bold tracking-[0.5em] text-[#25334A] focus:outline-none focus:ring-2 focus:ring-[#FF765E]/30 focus:border-[#FF765E]"
            />
          </div>

          <button
            type="submit"
            disabled={verifying}
            className="w-full flex items-center justify-center gap-2 py-3.5 px-5 rounded-2xl bg-gradient-to-r from-[#FF7E67] to-[#FF6F56] text-white text-xs font-heading font-bold shadow-[0_8px_20px_rgba(255,118,94,0.35)] hover:-translate-y-0.5 active:translate-y-0.5 transition-all disabled:opacity-60"
          >
            <span>{verifying ? 'Verifying...' : 'Unlock Admin Dashboard'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>

        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-2xl bg-white hover:bg-rose-50 border border-[#F0E5DA] text-[#687386] hover:text-rose-600 text-xs font-heading font-bold transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );
}
