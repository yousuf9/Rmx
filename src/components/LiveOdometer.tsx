import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { AlertTriangle, Maximize2, Minimize2 } from 'lucide-react';
import { formatDuration, formatShortTime } from '../constants/stations';
import type { ProjectConfig, TripRecord } from '../types/domain';

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

function RollingDigit({
  digit,
  digitClassName,
  cellClassName,
}: {
  digit: number;
  digitClassName: string;
  cellClassName?: string;
}) {
  return (
    <span
      className={`relative inline-flex overflow-hidden align-baseline ${cellClassName || ''}`}
      style={{ height: '1.15em', lineHeight: '1.15em' }}
      aria-hidden="true"
    >
      <motion.span
        initial={false}
        animate={{ y: `-${digit * 10}%` }}
        transition={{
          type: 'spring',
          stiffness: 230,
          damping: 26,
          mass: 0.7,
        }}
        className="flex flex-col will-change-transform"
      >
        {DIGITS.map((d) => (
          <span
            key={d}
            className={`flex items-center justify-center ${digitClassName}`}
            style={{ height: '1.15em', lineHeight: '1.15em' }}
          >
            {d}
          </span>
        ))}
      </motion.span>
    </span>
  );
}

interface LiveOdometerProps {
  value: number;
  decimals?: number;
  minIntegerDigits?: number;
  useGrouping?: boolean;
  mechanicalCells?: boolean;
  className?: string;
  digitClassName?: string;
}

export function LiveOdometer({
  value,
  decimals = 0,
  minIntegerDigits = 1,
  useGrouping = true,
  mechanicalCells = false,
  className = '',
  digitClassName = '',
}: LiveOdometerProps) {
  const safeVal = Number.isFinite(value) ? Math.max(0, value) : 0;
  const prevRef = useRef(safeVal);
  const [changed, setChanged] = useState(false);

  useEffect(() => {
    if (prevRef.current !== safeVal) {
      prevRef.current = safeVal;
      setChanged(true);
      const t = window.setTimeout(() => setChanged(false), 650);
      return () => window.clearTimeout(t);
    }
  }, [safeVal]);

  const fixed = safeVal.toFixed(decimals);
  const [intPartRaw, decPart] = fixed.split('.');
  const paddedInt = intPartRaw.padStart(minIntegerDigits, '0');

  let groupedInt = paddedInt;
  if (useGrouping) {
    groupedInt = paddedInt.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  const formatted = decPart !== undefined ? `${groupedInt}.${decPart}` : groupedInt;
  const chars = formatted.split('');

  return (
    <span
      className={`inline-flex items-baseline font-mono tabular-nums transition-opacity duration-200 ${className}`}
      aria-label={formatted}
    >
      {chars.map((ch, idx) => {
        const keyFromRight = chars.length - idx;
        if (ch >= '0' && ch <= '9') {
          return (
            <RollingDigit
              key={`d-${keyFromRight}`}
              digit={Number(ch)}
              digitClassName={digitClassName}
              cellClassName={
                mechanicalCells
                  ? `mx-[1.5px] px-[0.22em] rounded-[4px] border transition-colors duration-300 ${
                      changed
                        ? 'bg-[#23262d] border-[#e54d2e]/70'
                        : 'bg-[#1a1c21] border-zinc-800'
                    }`
                  : ''
              }
            />
          );
        }
        return (
          <span
            key={`s-${keyFromRight}`}
            aria-hidden="true"
            className={
              mechanicalCells
                ? 'px-[0.06em] text-zinc-500 font-semibold select-none'
                : 'select-none'
            }
          >
            {ch}
          </span>
        );
      })}
    </span>
  );
}

interface WallboardOverlayProps {
  open: boolean;
  onClose: () => void;
  config: ProjectConfig;
  nowMs: number;
  streamConnected: boolean;
  metrics: {
    completedM3: number;
    inTransitM3: number;
    arrivedM3: number;
    activeM3: number;
    inTransitCount: number;
    arrivedCount: number;
    completedCount: number;
    overdueCount: number;
    remainingM3: number;
    progressPct: number;
    committedPct: number;
  };
  activeTrips: Array<
    TripRecord & {
      transitMs: number;
      unloadingMs: number;
      isOverdue: boolean;
      isWarning: boolean;
      overdueByMin: number;
    }
  >;
}

export function WallboardOverlay({
  open,
  onClose,
  config,
  nowMs,
  streamConnected,
  metrics,
  activeTrips,
}: WallboardOverlayProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-[#0d0e10] text-zinc-100 flex flex-col overflow-y-auto">
      {/* Top Wallboard Bar */}
      <header className="px-6 sm:px-10 h-16 border-b border-zinc-800/90 flex items-center justify-between gap-6 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-display text-base sm:text-lg font-bold tracking-tight text-white truncate">
            {config.projectName}
          </span>
        </div>

        <div className="flex items-center gap-5 shrink-0">
          <div className="hidden sm:flex items-center gap-2 text-xs font-mono text-zinc-400">
            <span
              className={`w-2 h-2 rounded-full ${
                streamConnected ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
              aria-hidden="true"
            />
            <span>{streamConnected ? 'Live Stream' : 'Reconnecting'}</span>
            <span className="text-zinc-600">·</span>
            <span className="text-zinc-200 tabular-nums">{formatShortTime(new Date(nowMs))}</span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-zinc-200 bg-zinc-900 border border-zinc-700 hover:bg-zinc-800 rounded-md flex items-center gap-2 cursor-pointer"
          >
            <Minimize2 className="w-3.5 h-3.5" />
            <span>Exit Wallboard</span>
          </button>
        </div>
      </header>

      {/* Main Monumental Counter Display */}
      <div className="flex-1 px-6 sm:px-10 py-8 max-w-[1600px] w-full mx-auto flex flex-col justify-between gap-8">
        <div className="space-y-6">
          <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-6">
            <div className="space-y-2">
              <div className="text-xs font-medium text-zinc-400">
                Cumulative Concrete Placed (Live Real-Time Counter)
              </div>
              <div className="flex flex-wrap items-baseline gap-4">
                <LiveOdometer
                  value={metrics.completedM3}
                  decimals={1}
                  minIntegerDigits={5}
                  mechanicalCells
                  className="text-5xl sm:text-6xl lg:text-7xl font-bold text-white tracking-tight"
                />
                <span className="font-mono text-xl sm:text-2xl text-zinc-400 font-semibold">
                  m³ / {config.targetVolumeM3.toLocaleString()} m³
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-8">
              <div>
                <div className="text-xs text-zinc-400">Pour Completion</div>
                <div className="mt-1 flex items-baseline gap-1 text-3xl sm:text-4xl font-bold text-white">
                  <LiveOdometer value={metrics.progressPct} decimals={2} useGrouping={false} />
                  <span className="font-mono text-lg text-zinc-400">%</span>
                </div>
              </div>
              <div>
                <div className="text-xs text-zinc-400">Active Pipeline</div>
                <div className="mt-1 flex items-baseline gap-1.5 text-3xl sm:text-4xl font-bold text-amber-400">
                  <span className="font-mono text-xl">+</span>
                  <LiveOdometer value={metrics.activeM3} decimals={1} />
                  <span className="font-mono text-base text-zinc-400">m³</span>
                </div>
              </div>
            </div>
          </div>

          {/* Full-Width Animated Pour Bar */}
          <div className="w-full h-5 bg-zinc-900 border border-zinc-800 rounded-[4px] overflow-hidden relative">
            {metrics.activeM3 > 0 && (
              <motion.div
                initial={false}
                animate={{ width: `${Math.max(metrics.committedPct, 1.5)}%` }}
                transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                className="h-full bg-pipeline-hatch absolute left-0 top-0"
              />
            )}
            <motion.div
              initial={false}
              animate={{ width: `${metrics.progressPct}%` }}
              transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
              className="h-full bg-white absolute left-0 top-0"
            />
          </div>

          {/* 4 Big Animated Telemetry Counters */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#15171b] border border-zinc-800 rounded-lg p-5">
              <div className="text-xs text-zinc-400">In Transit Mixers</div>
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <LiveOdometer
                  value={metrics.inTransitCount}
                  className="text-4xl sm:text-5xl font-bold text-white"
                />
                <span className="font-mono text-sm text-zinc-400 tabular-nums">
                  {metrics.inTransitM3.toFixed(1)} m³
                </span>
              </div>
            </div>

            <div
              className={`border rounded-lg p-5 ${
                metrics.overdueCount > 0
                  ? 'bg-red-950/50 border-red-800'
                  : 'bg-[#15171b] border-zinc-800'
              }`}
            >
              <div className="text-xs text-zinc-400">
                Overdue (&ge;{config.overdueMinutes} min)
              </div>
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <LiveOdometer
                  value={metrics.overdueCount}
                  className={`text-4xl sm:text-5xl font-bold ${
                    metrics.overdueCount > 0 ? 'text-red-400' : 'text-white'
                  }`}
                />
                <span
                  className={`text-xs font-semibold ${
                    metrics.overdueCount > 0 ? 'text-red-300' : 'text-zinc-500'
                  }`}
                >
                  {metrics.overdueCount > 0 ? 'Action Required' : 'All Within SLA'}
                </span>
              </div>
            </div>

            <div className="bg-[#15171b] border border-zinc-800 rounded-lg p-5">
              <div className="text-xs text-zinc-400">Unloading On Site</div>
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <LiveOdometer
                  value={metrics.arrivedCount}
                  className="text-4xl sm:text-5xl font-bold text-indigo-300"
                />
                <span className="font-mono text-sm text-zinc-400 tabular-nums">
                  {metrics.arrivedM3.toFixed(1)} m³
                </span>
              </div>
            </div>

            <div className="bg-[#15171b] border border-zinc-800 rounded-lg p-5">
              <div className="text-xs text-zinc-400">Completed Loads</div>
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <LiveOdometer
                  value={metrics.completedCount}
                  className="text-4xl sm:text-5xl font-bold text-emerald-400"
                />
                <span className="font-mono text-sm text-zinc-400 tabular-nums">
                  {metrics.completedM3.toFixed(1)} m³
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Active Mixers Wallboard Feed */}
        <div className="bg-[#15171b] border border-zinc-800 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between">
            <span className="text-xs font-bold text-zinc-300">
              Active Fleet Board ({activeTrips.length} Mixers Active)
            </span>
            <span className="font-mono text-xs text-zinc-500 tabular-nums">
              10 RMX Plants · 5 Unloading Bays
            </span>
          </div>
          {activeTrips.length === 0 ? (
            <div className="p-8 text-center text-sm text-zinc-500">
              No active transit mixers currently in transit or unloading.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 divide-y md:divide-y-0 md:gap-px bg-zinc-800">
              {activeTrips.slice(0, 9).map((t) => (
                <div
                  key={t.id}
                  className={`p-4 flex items-center justify-between gap-3 ${
                    t.isOverdue ? 'bg-red-950/60' : 'bg-[#15171b]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-base font-bold text-white">{t.tmNumber}</span>
                      <span className="font-mono text-xs text-zinc-400 tabular-nums">
                        {t.quantityM3.toFixed(1)} m³
                      </span>
                    </div>
                    <div className="text-xs text-zinc-400 truncate mt-0.5">
                      <span className="font-mono text-zinc-300">{t.plantId}</span>
                      {t.unloadingPointId ? ` → ${t.unloadingPointId}` : ' → En route'}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div
                      className={`font-mono text-base font-bold tabular-nums ${
                        t.isOverdue
                          ? 'text-red-400'
                          : t.status === 'ARRIVED'
                            ? 'text-indigo-300'
                            : 'text-white'
                      }`}
                    >
                      {formatDuration(t.status === 'ARRIVED' ? t.unloadingMs : t.transitMs)}
                    </div>
                    <div className="text-[11px] font-semibold">
                      {t.isOverdue ? (
                        <span className="text-red-400 inline-flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3" />
                          OVERDUE +{t.overdueByMin}m
                        </span>
                      ) : t.status === 'ARRIVED' ? (
                        <span className="text-indigo-300">Unloading</span>
                      ) : (
                        <span className="text-zinc-400">In Transit</span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function WallboardTriggerButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium text-zinc-200 bg-white/[0.06] border border-zinc-700/80 hover:bg-white/[0.11] rounded-md transition-colors duration-150 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
    >
      <Maximize2 className="w-3.5 h-3.5" />
      <span>Live Counter Wallboard</span>
    </button>
  );
}
