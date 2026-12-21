import { useState } from 'react';
import { ArrowLeft, Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import { verifyControlTowerPassword } from '../lib/api';

interface ControlTowerLockGateProps {
  onUnlock: () => void;
  onReturnToDispatch: () => void;
}

export function ControlTowerLockGate({
  onUnlock,
  onReturnToDispatch,
}: ControlTowerLockGateProps) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) {
      setError('Enter the Control Tower password to unlock the dashboard.');
      return;
    }

    setVerifying(true);
    setError(null);
    try {
      await verifyControlTowerPassword(password);
      setPassword('');
      setShowPassword(false);
      onUnlock();
    } catch (err) {
      const e2 = err as Error;
      setError(e2.message || 'Unable to unlock Control Tower.');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="min-h-[60vh] flex items-center justify-center py-8 px-2">
      <div className="w-full max-w-md bg-white border border-[#dce4f0] rounded-lg shadow-lg overflow-hidden">
        <div className="h-[3px] w-full bg-adani-spectrum" />

        <div className="bg-[#071936] text-white px-6 py-5 border-b border-white/10">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-md bg-[#0b74b0]/25 border border-sky-400/35 flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5 text-sky-300" />
            </div>
            <div>
              <h2 className="font-display text-lg font-bold tracking-tight text-white">
                Control Tower Restricted
              </h2>
              <p className="text-xs text-blue-200/80 mt-0.5">
                Executive dashboard access for authorized personnel only
              </p>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="p-3 bg-[#f3f6fb] border border-[#dce4f0] rounded-md flex items-start gap-2.5 text-xs text-slate-700">
            <ShieldCheck className="w-4 h-4 text-[#0b74b0] shrink-0 mt-0.5" />
            <span>
              Plant Dispatch, Ack Arrival, Unloading, and Fleet views remain open for field operators. Enter
              the Control Tower password to open the live campaign dashboard.
            </span>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="control-tower-password"
              className="block text-xs font-semibold text-[#071936]"
            >
              Control Tower Password
            </label>
            <div className="relative">
              <input
                id="control-tower-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError(null);
                }}
                autoFocus
                autoComplete="current-password"
                disabled={verifying}
                placeholder="Enter dashboard password"
                className="w-full min-h-[42px] pl-3 pr-10 py-2 text-sm text-[#071936] bg-white border border-[#c6d4e8] rounded-md focus:outline-none focus:ring-2 focus:ring-[#0b74b0]/30 focus:border-[#0b74b0] disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                disabled={verifying}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-[#071936] rounded-md cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="p-3 bg-rose-50 border border-rose-200 rounded-md text-xs font-medium text-rose-800"
            >
              {error}
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 pt-1">
            <button
              type="button"
              onClick={onReturnToDispatch}
              disabled={verifying}
              className="min-h-[40px] px-3.5 py-2 text-xs font-semibold text-[#071936] bg-[#f3f6fb] border border-[#c6d4e8] hover:bg-[#e7effa] rounded-md transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Dispatch TM</span>
            </button>

            <button
              type="submit"
              disabled={verifying || !password}
              className="min-h-[40px] px-5 py-2 text-xs font-semibold text-white bg-adani-spectrum hover:brightness-110 rounded-md transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-xs"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>{verifying ? 'Verifying…' : 'Unlock Control Tower'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
