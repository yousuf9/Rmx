import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { AlertTriangle, Maximize2, Minimize2 } from 'lucide-react';
import { RMX_PLANTS, UNLOADING_POINTS } from '../constants/stations';
import type { ProjectConfig, TripRecord } from '../types/domain';
import { LiveClock, LiveElapsedTimer } from './LiveTimers';

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const HERO_IMAGE_PATH = '/src/assets/images/adani_pour_hero_1796709447164.jpg';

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
      className={`relative inline-block overflow-hidden select-none align-bottom ${cellClassName || ''}`}
      style={{ height: '1.2em', lineHeight: '1.2em' }}
      aria-hidden="true"
    >
      <motion.span
        initial={false}
        animate={{ y: `${-digit * 1.2}em` }}
        transition={{
          type: 'spring',
          stiffness: 230,
          damping: 26,
          mass: 0.7,
        }}
        className="flex flex-col items-center will-change-transform"
      >
        {DIGITS.map((d) => (
          <span
            key={d}
            className={`flex items-center justify-center shrink-0 ${digitClassName}`}
            style={{ height: '1.2em', lineHeight: '1.2em' }}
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
      const t = window.setTimeout(() => setChanged(false), 750);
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
      className={`inline-flex items-center font-mono tabular-nums leading-none transition-opacity duration-200 ${className}`}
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
                  ? `mx-[1.5px] px-[0.22em] rounded-[5px] border transition-colors duration-300 ${
                      changed
                        ? 'bg-[#123368] border-[#38bdf8]'
                        : 'bg-[#0b2147]/90 border-[#214073]'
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
            style={{ height: '1.2em', lineHeight: '1.2em' }}
            className={`inline-flex items-center ${
              mechanicalCells
                ? 'px-[0.06em] text-blue-300/60 font-semibold select-none'
                : 'select-none'
            }`}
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
  streamConnected: boolean;
  metrics: {
    completedM3: number;
    inTransitM3: number;
    arrivedM3: number;
    activeM3: number;
    totalDispatchedM3: number;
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
      dispatchMs: number;
      arrivedMs: number | null;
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
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      className="fixed inset-0 z-50 bg-[#051229] text-blue-50 flex flex-col overflow-y-auto"
    >
      {/* Adani Signature Tricolor Top Ribbon */}
      <div className="h-1 w-full bg-adani-spectrum shrink-0" />

      {/* Atmospheric Twilight Batching Plant Backdrop */}
      <div className="relative flex-1 flex flex-col">
        <div className="absolute inset-0 pointer-events-none overflow-hidden">
          <img
            src={HERO_IMAGE_PATH}
            alt="Adani Cement batching plant and transit mixer fleet"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover opacity-20"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-[#051229]/90 via-[#071936]/92 to-[#051229]" />
        </div>

        {/* Top Wallboard Bar */}
        <header className="relative z-10 px-6 sm:px-10 h-16 border-b border-white/10 flex items-center justify-between gap-6 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-12 bg-[#f5f5f5] border border-white/20 rounded-md overflow-hidden flex items-center justify-center shrink-0">
              <img
                src="/assets/aistudio/images_ea3c5bd5.jpg"
                alt="Adani Cement logo"
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain"
              />
            </div>
            <span className="font-display text-sm font-bold tracking-wide text-[#38bdf8] whitespace-nowrap">
              ADANI CEMENT
            </span>
            <span className="text-blue-400/40" aria-hidden="true">
              /
            </span>
            <span className="font-display text-base sm:text-lg font-bold tracking-tight text-white truncate">
              {config.projectName}
            </span>
          </div>

          <div className="flex items-center gap-5 shrink-0">
            <div className="hidden sm:flex items-center gap-2 text-xs font-mono text-blue-200/80">
              <span
                className={`w-2 h-2 rounded-full ${
                  streamConnected ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
                aria-hidden="true"
              />
              <span>{streamConnected ? 'Live Stream' : 'Reconnecting'}</span>
              <span className="text-blue-400/40">·</span>
              <LiveClock className="text-white tabular-nums" />
            </div>

            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-white bg-white/10 border border-white/20 hover:bg-white/15 rounded-md flex items-center gap-2 cursor-pointer"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              <span>Exit Wallboard</span>
            </button>

            <div className="h-10 w-12 sm:h-11 sm:w-14 bg-[#f5f5f5] border border-white/20 rounded-md overflow-hidden flex items-center justify-center shrink-0">
              <img
                src="/assets/aistudio/images_ea3c5bd5.jpg"
                alt="Adani Cement logo"
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain"
              />
            </div>
          </div>
        </header>

        {/* Main Monumental Counter Display */}
        <div className="relative z-10 flex-1 px-6 sm:px-10 py-8 max-w-[1600px] w-full mx-auto flex flex-col justify-between gap-8">
          <div className="space-y-6">
            <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-6">
              <div className="space-y-2">
                <div className="text-xs font-medium text-emerald-300">
                  Live Actual Qty Placed (Completed on Site)
                </div>
                <div className="flex flex-wrap items-baseline gap-4">
                  <LiveOdometer
                    value={metrics.completedM3}
                    decimals={1}
                    minIntegerDigits={5}
                    mechanicalCells
                    className="text-5xl sm:text-6xl lg:text-7xl font-bold text-white tracking-tight"
                  />
                  <span className="font-mono text-xl sm:text-2xl text-blue-200/75 font-semibold">
                    m³ / {config.targetVolumeM3.toLocaleString()} m³
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-end gap-8">
                <div>
                  <div className="text-xs text-sky-300">Live Dispatched Qty</div>
                  <div className="mt-1 flex items-baseline gap-1.5 text-3xl sm:text-4xl font-bold text-sky-300">
                    <LiveOdometer value={metrics.totalDispatchedM3} decimals={1} />
                    <span className="font-mono text-base text-blue-200/70">m³</span>
                  </div>
                </div>
                <div>
                  <div className="text-xs text-blue-200/75">Pour Completion</div>
                  <div className="mt-1 flex items-baseline gap-1 text-3xl sm:text-4xl font-bold text-white">
                    <LiveOdometer value={metrics.progressPct} decimals={2} useGrouping={false} />
                    <span className="font-mono text-lg text-blue-300">%</span>
                  </div>
                </div>
                <div>
                  <div className="text-xs text-blue-200/75">Active Pipeline</div>
                  <div className="mt-1 flex items-baseline gap-1.5 text-3xl sm:text-4xl font-bold text-purple-300">
                    <span className="font-mono text-xl">+</span>
                    <LiveOdometer value={metrics.activeM3} decimals={1} />
                    <span className="font-mono text-base text-blue-200/70">m³</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Full-Width Animated Adani Spectrum Pour Bar */}
            <div className="w-full h-5 bg-[#0b2147] border border-white/15 rounded-[4px] overflow-hidden relative">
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
                className="h-full bg-adani-spectrum absolute left-0 top-0"
              />
            </div>

            {/* 4 Big Animated Telemetry Counters */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-[#0b2147]/80 border border-white/10 rounded-lg p-5">
                <div className="text-xs text-blue-200/75">In Transit Qty</div>
                <div className="mt-2 flex items-baseline justify-between gap-2">
                  <span className="inline-flex items-baseline gap-1.5 text-4xl sm:text-5xl font-bold text-sky-300">
                    <LiveOdometer value={metrics.inTransitM3} decimals={1} />
                    <span className="font-mono text-lg">m³</span>
                  </span>
                  <span className="font-mono text-sm text-blue-200/80 tabular-nums">
                    {metrics.inTransitCount} TMs
                  </span>
                </div>
              </div>

              <div className="bg-[#0b2147]/80 border border-white/10 rounded-lg p-5">
                <div className="text-xs text-blue-200/75">Unloading On Site Qty</div>
                <div className="mt-2 flex items-baseline justify-between gap-2">
                  <span className="inline-flex items-baseline gap-1.5 text-4xl sm:text-5xl font-bold text-purple-300">
                    <LiveOdometer value={metrics.arrivedM3} decimals={1} />
                    <span className="font-mono text-lg">m³</span>
                  </span>
                  <span className="font-mono text-sm text-purple-200/80 tabular-nums">
                    {metrics.arrivedCount} TMs
                  </span>
                </div>
              </div>

              <div className="bg-[#0b2147]/80 border border-white/10 rounded-lg p-5">
                <div className="text-xs text-emerald-200/85">Actual Placed Qty</div>
                <div className="mt-2 flex items-baseline justify-between gap-2">
                  <span className="inline-flex items-baseline gap-1.5 text-4xl sm:text-5xl font-bold text-emerald-400">
                    <LiveOdometer value={metrics.completedM3} decimals={1} />
                    <span className="font-mono text-lg">m³</span>
                  </span>
                  <span className="font-mono text-sm text-emerald-300/80 tabular-nums">
                    {metrics.completedCount} done
                  </span>
                </div>
              </div>

              <div
                className={`border rounded-lg p-5 ${
                  metrics.overdueCount > 0
                    ? 'bg-rose-950/60 border-rose-500/60'
                    : 'bg-[#0b2147]/80 border-white/10'
                }`}
              >
                <div className="text-xs text-blue-200/75">
                  Overdue (&ge;{config.overdueMinutes} min)
                </div>
                <div className="mt-2 flex items-baseline justify-between gap-2">
                  <LiveOdometer
                    value={metrics.overdueCount}
                    className={`text-4xl sm:text-5xl font-bold ${
                      metrics.overdueCount > 0 ? 'text-rose-400' : 'text-white'
                    }`}
                  />
                  <span
                    className={`text-xs font-semibold ${
                      metrics.overdueCount > 0 ? 'text-rose-300' : 'text-blue-200/60'
                    }`}
                  >
                    {metrics.overdueCount > 0 ? 'Action Required' : 'Within SLA'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Active Mixers Wallboard Feed */}
          <div className="bg-[#0b2147]/80 border border-white/10 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between">
              <span className="text-xs font-bold text-white">
                Active Fleet Board ({activeTrips.length} Mixers Active)
              </span>
              <span className="font-mono text-xs text-blue-200/70 tabular-nums">
                {RMX_PLANTS.length} RMX Plants · {UNLOADING_POINTS.length === 1 ? UNLOADING_POINTS[0].name : `${UNLOADING_POINTS.length} Unloading Bays`}
              </span>
            </div>
            {activeTrips.length === 0 ? (
              <div className="p-8 text-center text-sm text-blue-200/60">
                No active transit mixers currently in transit or unloading.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-px bg-white/10">
                {activeTrips.slice(0, 9).map((t) => (
                  <div
                    key={t.id}
                    className={`p-4 flex items-center justify-between gap-3 ${
                      t.isOverdue ? 'bg-rose-950/70' : 'bg-[#091c3d]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-base font-bold text-white">
                          {t.tmNumber}
                        </span>
                        <span className="font-mono text-xs text-blue-200/75 tabular-nums">
                          {t.quantityM3.toFixed(1)} m³
                        </span>
                      </div>
                      <div className="text-xs text-blue-200/75 truncate mt-0.5">
                        <span className="font-mono text-sky-300">{t.plantId}</span>
                        {t.pumpName
                          ? ` → ${t.pumpName}${t.zone ? ` (${t.zone})` : ''}`
                          : t.unloadingPointId
                            ? ` → ${t.unloadingPointId}`
                            : ' → En route'}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div
                        className={`font-mono text-base font-bold tabular-nums ${
                          t.isOverdue
                            ? 'text-rose-400'
                            : t.status === 'ARRIVED'
                              ? 'text-purple-300'
                              : 'text-white'
                        }`}
                      >
                        <LiveElapsedTimer
                          sinceMs={
                            t.status === 'ARRIVED' ? (t.arrivedMs ?? t.dispatchMs) : t.dispatchMs
                          }
                        />
                      </div>
                      <div className="text-[11px] font-semibold">
                        {t.isOverdue ? (
                          <span className="text-rose-400 inline-flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3" />
                            OVERDUE +{t.overdueByMin}m
                          </span>
                        ) : t.status === 'ARRIVED' ? (
                          <span className="text-purple-300">Unloading</span>
                        ) : (
                          <span className="text-sky-300">In Transit</span>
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
    </motion.div>
  );
}

export function WallboardTriggerButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-white bg-white/10 border border-white/20 hover:bg-white/20 rounded-md transition-colors duration-150 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
    >
      <Maximize2 className="w-3.5 h-3.5" />
      <span>Wallboard</span>
    </button>
  );
}
