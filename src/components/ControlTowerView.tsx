import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Database,
  Download,
  Lock,
  Phone,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  formatDuration,
  formatShortTime,
  RMX_PLANTS,
  UNLOADING_POINTS,
} from '../constants/stations';
import {
  fetchDriverContact,
  resetShiftData,
  seedDemoShift,
  setClientShiftPin,
  updateProjectConfig,
} from '../lib/api';
import type { ProjectConfig, TripRecord } from '../types/domain';
import { LiveOdometer, WallboardOverlay, WallboardTriggerButton } from './LiveOdometer';

interface ControlTowerViewProps {
  trips: TripRecord[];
  config: ProjectConfig;
  loading: boolean;
  streamConnected: boolean;
  onNavigateTab: (tab: 'dispatch' | 'receive') => void;
  onRequirePin: () => void;
}

type StatusFilter = 'ACTIVE' | 'IN_TRANSIT' | 'OVERDUE' | 'ARRIVED' | 'COMPLETED' | 'ALL';

function parseIsoMs(iso: string | null): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

export function ControlTowerView({
  trips,
  config,
  loading,
  streamConnected,
  onNavigateTab,
  onRequirePin,
}: ControlTowerViewProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ACTIVE');
  const [plantFilter, setPlantFilter] = useState<string>('ALL');
  const [pointFilter, setPointFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [wallboardOpen, setWallboardOpen] = useState(false);

  const [seeding, setSeeding] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const [contactCache, setContactCache] = useState<Record<string, string | null>>({});
  const [loadingContactId, setLoadingContactId] = useState<string | null>(null);

  const [showSlaModal, setShowSlaModal] = useState(false);
  const [draftName, setDraftName] = useState(config.projectName);
  const [draftTarget, setDraftTarget] = useState(String(config.targetVolumeM3));
  const [draftWarn, setDraftWarn] = useState(String(config.warningMinutes));
  const [draftOverdue, setDraftOverdue] = useState(String(config.overdueMinutes));
  const [draftPin, setDraftPin] = useState('');
  const [clearPin, setClearPin] = useState(false);
  const [savingSla, setSavingSla] = useState(false);
  const [slaError, setSlaError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setDraftName(config.projectName);
    setDraftTarget(String(config.targetVolumeM3));
    setDraftWarn(String(config.warningMinutes));
    setDraftOverdue(String(config.overdueMinutes));
  }, [config]);

  const warningMs = config.warningMinutes * 60_000;
  const overdueMs = config.overdueMinutes * 60_000;

  const enrichedTrips = useMemo(() => {
    return trips.map((trip) => {
      const dispatchMs = parseIsoMs(trip.dispatchedAt) ?? nowMs;
      const arrivedMs = parseIsoMs(trip.arrivedAt);
      const completedMs = parseIsoMs(trip.completedAt);

      let transitMs = 0;
      if (trip.status === 'IN_TRANSIT') {
        transitMs = Math.max(0, nowMs - dispatchMs);
      } else if (arrivedMs !== null) {
        transitMs = Math.max(0, arrivedMs - dispatchMs);
      }

      let unloadingMs = 0;
      if (trip.status === 'ARRIVED' && arrivedMs !== null) {
        unloadingMs = Math.max(0, nowMs - arrivedMs);
      } else if (trip.status === 'COMPLETED' && arrivedMs !== null && completedMs !== null) {
        unloadingMs = Math.max(0, completedMs - arrivedMs);
      }

      const isOverdue = trip.status === 'IN_TRANSIT' && transitMs >= overdueMs;
      const isWarning = trip.status === 'IN_TRANSIT' && !isOverdue && transitMs >= warningMs;
      const overdueByMin = isOverdue ? Math.floor((transitMs - overdueMs) / 60_000) : 0;
      const slaRatio = Math.min(100, (transitMs / Math.max(1, overdueMs)) * 100);

      return {
        ...trip,
        dispatchMs,
        transitMs,
        unloadingMs,
        isOverdue,
        isWarning,
        overdueByMin,
        slaRatio,
      };
    });
  }, [trips, nowMs, warningMs, overdueMs]);

  const metrics = useMemo(() => {
    let completedM3 = 0;
    let inTransitM3 = 0;
    let arrivedM3 = 0;
    let inTransitCount = 0;
    let arrivedCount = 0;
    let completedCount = 0;
    let overdueCount = 0;

    for (const t of enrichedTrips) {
      if (t.status === 'COMPLETED') {
        completedM3 += t.quantityM3;
        completedCount += 1;
      } else if (t.status === 'IN_TRANSIT') {
        inTransitM3 += t.quantityM3;
        inTransitCount += 1;
        if (t.isOverdue) overdueCount += 1;
      } else if (t.status === 'ARRIVED') {
        arrivedM3 += t.quantityM3;
        arrivedCount += 1;
      }
    }

    const activeM3 = inTransitM3 + arrivedM3;
    const progressPct = Math.min(100, (completedM3 / Math.max(1, config.targetVolumeM3)) * 100);
    const committedPct = Math.min(
      100,
      ((completedM3 + activeM3) / Math.max(1, config.targetVolumeM3)) * 100,
    );

    return {
      completedM3,
      inTransitM3,
      arrivedM3,
      activeM3,
      inTransitCount,
      arrivedCount,
      completedCount,
      overdueCount,
      remainingM3: Math.max(0, config.targetVolumeM3 - completedM3),
      progressPct,
      committedPct,
    };
  }, [enrichedTrips, config.targetVolumeM3]);

  const filteredTrips = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return enrichedTrips
      .filter((t) => {
        if (statusFilter === 'ACTIVE' && t.status === 'COMPLETED') return false;
        if (statusFilter === 'IN_TRANSIT' && t.status !== 'IN_TRANSIT') return false;
        if (statusFilter === 'OVERDUE' && !t.isOverdue) return false;
        if (statusFilter === 'ARRIVED' && t.status !== 'ARRIVED') return false;
        if (statusFilter === 'COMPLETED' && t.status !== 'COMPLETED') return false;
        if (plantFilter !== 'ALL' && t.plantId !== plantFilter) return false;
        if (pointFilter !== 'ALL' && t.unloadingPointId !== pointFilter) return false;
        if (q) {
          const hay = `${t.tmNumber} ${t.tripCode} ${t.plantId} ${t.plantName} ${t.unloadingPointId} ${t.unloadingPointName}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
        return b.dispatchMs - a.dispatchMs;
      });
  }, [enrichedTrips, statusFilter, plantFilter, pointFilter, searchQuery]);

  const plantStats = useMemo(() => {
    const rows = RMX_PLANTS.map((plant) => {
      let dispatchedTrips = 0;
      let inTransit = 0;
      let totalM3 = 0;
      for (const t of enrichedTrips) {
        if (t.plantId === plant.id) {
          dispatchedTrips += 1;
          totalM3 += t.quantityM3;
          if (t.status === 'IN_TRANSIT') inTransit += 1;
        }
      }
      return { ...plant, dispatchedTrips, inTransit, totalM3 };
    });
    const maxM3 = Math.max(1, ...rows.map((r) => r.totalM3));
    return rows.map((r) => ({ ...r, sharePct: (r.totalM3 / maxM3) * 100 }));
  }, [enrichedTrips]);

  const pointStats = useMemo(() => {
    return UNLOADING_POINTS.map((point) => {
      let unloadingNow = 0;
      let completedTrips = 0;
      let receivedM3 = 0;
      for (const t of enrichedTrips) {
        if (t.unloadingPointId === point.id) {
          if (t.status === 'ARRIVED') unloadingNow += 1;
          if (t.status === 'COMPLETED') {
            completedTrips += 1;
            receivedM3 += t.quantityM3;
          }
        }
      }
      return { ...point, unloadingNow, completedTrips, receivedM3 };
    });
  }, [enrichedTrips]);

  const handleRevealContact = async (tripId: string) => {
    if (contactCache[tripId] !== undefined) return;
    setLoadingContactId(tripId);
    try {
      const mobile = await fetchDriverContact(tripId);
      setContactCache((prev) => ({ ...prev, [tripId]: mobile || 'Not recorded' }));
    } catch {
      setContactCache((prev) => ({ ...prev, [tripId]: 'Unavailable' }));
    } finally {
      setLoadingContactId(null);
    }
  };

  const handleSeedDemo = async () => {
    setSeeding(true);
    setBannerError(null);
    try {
      await seedDemoShift();
    } catch (err) {
      const e = err as Error & { code?: string };
      if (e.code === 'PIN_REQUIRED') {
        onRequirePin();
      } else {
        setBannerError(e.message || 'Unable to load demo shift.');
      }
    } finally {
      setSeeding(false);
    }
  };

  const handleResetShift = async () => {
    setResetting(true);
    setBannerError(null);
    try {
      await resetShiftData();
      setConfirmReset(false);
    } catch (err) {
      const e = err as Error & { code?: string };
      if (e.code === 'PIN_REQUIRED') {
        onRequirePin();
      } else {
        setBannerError(e.message || 'Unable to clear shift.');
      }
    } finally {
      setResetting(false);
    }
  };

  const handleSaveSla = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSla(true);
    setSlaError(null);
    try {
      const payload: {
        projectName: string;
        targetVolumeM3: number;
        warningMinutes: number;
        overdueMinutes: number;
        shiftPin?: string;
      } = {
        projectName: draftName,
        targetVolumeM3: Number(draftTarget),
        warningMinutes: Number(draftWarn),
        overdueMinutes: Number(draftOverdue),
      };
      if (clearPin) {
        payload.shiftPin = '';
      } else if (draftPin.trim().length > 0) {
        payload.shiftPin = draftPin.trim();
      }

      await updateProjectConfig(payload);
      if (clearPin) {
        setClientShiftPin('');
        window.localStorage.removeItem('mixflow_shift_pin');
      } else if (draftPin.trim().length > 0) {
        setClientShiftPin(draftPin.trim());
        window.localStorage.setItem('mixflow_shift_pin', draftPin.trim());
      }
      setDraftPin('');
      setClearPin(false);
      setShowSlaModal(false);
    } catch (err) {
      const e2 = err as Error & { code?: string };
      if (e2.code === 'PIN_REQUIRED') {
        setShowSlaModal(false);
        onRequirePin();
      } else {
        setSlaError(e2.message || 'Failed to update settings.');
      }
    } finally {
      setSavingSla(false);
    }
  };

  const handleExportCsv = () => {
    const header = [
      'Trip ID',
      'TM Number',
      'Status',
      'RMX Plant',
      'Quantity (m3)',
      'Dispatched At',
      'Unloading Point',
      'Arrived At',
      'Completed At',
      'Notes',
    ];
    const rows = filteredTrips.map((t) => [
      t.tripCode,
      t.tmNumber,
      t.isOverdue ? 'OVERDUE' : t.status,
      `${t.plantId} ${t.plantName}`,
      t.quantityM3.toFixed(2),
      t.dispatchedAt,
      t.unloadingPointId ? `${t.unloadingPointId} ${t.unloadingPointName}` : '',
      t.arrivedAt || '',
      t.completedAt || '',
      t.notes.replace(/"/g, '""'),
    ]);
    const csv = [header, ...rows].map((r) => r.map((c) => `"${c}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `mixflow-trips-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const quarterVol = config.targetVolumeM3 / 4;

  return (
    <div className="space-y-6">
      {/* Dominant Focal Anchor: Deep Basalt Pour Command & Live Display Counter */}
      <section className="bg-[#121315] text-zinc-100 rounded-lg border border-zinc-800 overflow-hidden">
        <div className="p-5 sm:p-7 space-y-6">
          {/* Header Row */}
          <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-zinc-400">
                <span className="inline-flex items-center gap-1.5 text-zinc-200 font-medium">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      streamConnected ? 'bg-emerald-400' : 'bg-amber-400'
                    }`}
                    aria-hidden="true"
                  />
                  <span>{streamConnected ? 'Live Stream' : 'Reconnecting'}</span>
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-zinc-300 tabular-nums">
                  {formatShortTime(new Date(nowMs))}
                </span>
                <span aria-hidden="true">·</span>
                <span>Transit SLA {config.overdueMinutes} min</span>
                <span aria-hidden="true">·</span>
                <span>{config.pinProtected ? 'Shift PIN Protected' : 'Open Field Capture'}</span>
              </div>
              <h1 className="text-xl sm:text-2xl lg:text-[26px] font-bold text-white tracking-[-0.025em] leading-tight">
                {config.projectName}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {trips.length === 0 && !loading && (
                <button
                  type="button"
                  onClick={handleSeedDemo}
                  disabled={seeding}
                  className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-white bg-[#e54d2e] hover:bg-[#c93d20] rounded-md transition-colors duration-150 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Database className="w-3.5 h-3.5" />
                  <span>{seeding ? 'Loading Shift...' : 'Load Demo Shift'}</span>
                </button>
              )}
              <WallboardTriggerButton onClick={() => setWallboardOpen(true)} />
              <button
                type="button"
                onClick={handleExportCsv}
                className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium text-zinc-200 bg-white/[0.06] border border-zinc-700/80 hover:bg-white/[0.11] rounded-md transition-colors duration-150 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export CSV</span>
              </button>
              <button
                type="button"
                onClick={() => setShowSlaModal(true)}
                className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium text-zinc-200 bg-white/[0.06] border border-zinc-700/80 hover:bg-white/[0.11] rounded-md transition-colors duration-150 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>SLA &amp; PIN</span>
              </button>
              {trips.length > 0 && !confirmReset && (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="min-h-[38px] px-3 py-1.5 text-xs font-medium text-zinc-400 hover:text-red-400 transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Clear Shift</span>
                </button>
              )}
              {confirmReset && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={resetting}
                    onClick={handleResetShift}
                    className="min-h-[38px] px-3 py-1.5 text-xs font-semibold text-white bg-red-600 rounded-md hover:bg-red-700 whitespace-nowrap cursor-pointer"
                  >
                    {resetting ? 'Clearing...' : 'Confirm Clear'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="min-h-[38px] px-2.5 py-1.5 text-xs font-medium text-zinc-400 hover:text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </div>

          {bannerError && (
            <div className="p-3 bg-red-950/70 border border-red-800 rounded-md text-xs text-red-200">
              {bannerError}
            </div>
          )}

          {/* Animated Rolling-Digit Pour Counter + Graduated Scale */}
          <div className="space-y-4">
            <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-zinc-400">
                  Live Concrete Placed Counter
                </div>
                <div className="flex flex-wrap items-baseline gap-3">
                  <LiveOdometer
                    value={metrics.completedM3}
                    decimals={1}
                    minIntegerDigits={5}
                    mechanicalCells
                    className="text-3xl sm:text-4xl lg:text-[42px] font-bold text-white tracking-tight"
                  />
                  <span className="text-sm text-zinc-400">
                    m³ placed of{' '}
                    <strong className="font-mono text-zinc-200 tabular-nums">
                      {config.targetVolumeM3.toLocaleString()} m³
                    </strong>
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-mono tabular-nums text-zinc-400">
                <span className="inline-flex items-baseline gap-1">
                  <LiveOdometer
                    value={metrics.progressPct}
                    decimals={2}
                    useGrouping={false}
                    className="text-white font-bold"
                  />
                  <strong className="text-white">%</strong>
                  <span>complete</span>
                </span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-baseline gap-1">
                  <strong className="text-amber-400">+</strong>
                  <LiveOdometer
                    value={metrics.activeM3}
                    decimals={1}
                    className="text-amber-400 font-bold"
                  />
                  <strong className="text-amber-400">m³</strong>
                  <span>in pipeline</span>
                </span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-baseline gap-1">
                  <LiveOdometer
                    value={metrics.remainingM3}
                    decimals={1}
                    className="text-zinc-200 font-semibold"
                  />
                  <span>m³ remaining</span>
                </span>
              </div>
            </div>

            {/* Dual-Layer Precision Track with Animated Motion Fill & Ruler Ticks */}
            <div className="space-y-1.5">
              <div className="w-full h-3.5 bg-zinc-800/90 rounded-[4px] overflow-hidden relative">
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
                <div className="absolute inset-0 grid grid-cols-4 pointer-events-none">
                  <div className="border-r border-[#121315]/50" />
                  <div className="border-r border-[#121315]/50" />
                  <div className="border-r border-[#121315]/50" />
                  <div />
                </div>
              </div>

              <div className="flex items-center justify-between font-mono text-[10.5px] text-zinc-500 tabular-nums">
                <span>0 m³</span>
                <span className="hidden sm:inline">
                  {Math.round(quarterVol).toLocaleString()} m³
                </span>
                <span>{Math.round(quarterVol * 2).toLocaleString()} m³</span>
                <span className="hidden sm:inline">
                  {Math.round(quarterVol * 3).toLocaleString()} m³
                </span>
                <span>{config.targetVolumeM3.toLocaleString()} m³</span>
              </div>
            </div>
          </div>
        </div>

        {/* 4-Column Animated Rolling Telemetry Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 border-t border-zinc-800 divide-y lg:divide-y-0 divide-x divide-zinc-800 bg-[#17191d]">
          <div className="px-5 py-4">
            <div className="text-[11.5px] font-medium text-zinc-400">In Transit</div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <LiveOdometer
                value={metrics.inTransitCount}
                className="text-2xl font-bold text-white"
              />
              <span className="font-mono text-xs text-zinc-400 tabular-nums inline-flex items-baseline gap-1">
                <LiveOdometer value={metrics.inTransitM3} decimals={1} />
                <span>m³</span>
              </span>
            </div>
          </div>

          <div
            className={`px-5 py-4 transition-colors ${
              metrics.overdueCount > 0 ? 'bg-red-950/45' : ''
            }`}
          >
            <div className="text-[11.5px] font-medium text-zinc-400">
              Overdue (&ge;{config.overdueMinutes}m)
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <LiveOdometer
                value={metrics.overdueCount}
                className={`text-2xl font-bold ${
                  metrics.overdueCount > 0 ? 'text-red-400' : 'text-white'
                }`}
              />
              <span
                className={`text-xs font-medium ${
                  metrics.overdueCount > 0 ? 'text-red-300' : 'text-zinc-500'
                }`}
              >
                {metrics.overdueCount > 0 ? 'Past SLA' : 'Within SLA'}
              </span>
            </div>
          </div>

          <div className="px-5 py-4">
            <div className="text-[11.5px] font-medium text-zinc-400">Unloading On Site</div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <LiveOdometer
                value={metrics.arrivedCount}
                className="text-2xl font-bold text-white"
              />
              <span className="font-mono text-xs text-zinc-400 tabular-nums inline-flex items-baseline gap-1">
                <LiveOdometer value={metrics.arrivedM3} decimals={1} />
                <span>m³</span>
              </span>
            </div>
          </div>

          <div className="px-5 py-4">
            <div className="text-[11.5px] font-medium text-zinc-400">Completed Loads</div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <LiveOdometer
                value={metrics.completedCount}
                className="text-2xl font-bold text-emerald-400"
              />
              <span className="font-mono text-xs text-zinc-400 tabular-nums inline-flex items-baseline gap-1">
                <LiveOdometer value={metrics.completedM3} decimals={1} />
                <span>m³</span>
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Overdue Alert Strip (Actionable, High-Contrast, Zero Clutter) */}
      {metrics.overdueCount > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-lg px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3">
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5 sm:mt-0" />
            <div className="text-sm text-red-950">
              <strong>
                {metrics.overdueCount} transit {metrics.overdueCount === 1 ? 'mixer has' : 'mixers have'}{' '}
                exceeded the {config.overdueMinutes}-minute workability SLA.
              </strong>{' '}
              Highlighted at the top of the dispatch board below.
            </div>
          </div>
          <button
            type="button"
            onClick={() => setStatusFilter('OVERDUE')}
            className="min-h-[36px] px-3.5 py-1.5 text-xs font-semibold text-red-900 bg-white border border-red-300 rounded-md hover:bg-red-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Isolate Overdue ({metrics.overdueCount})
          </button>
        </div>
      )}

      {/* Live Transit & Receipt Ledger */}
      <section className="bg-white border border-[#e4e4df] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#e4e4df] flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3.5">
          {/* Functional Segmented Status Tabs */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#f4f4f1] rounded-md w-fit">
            {(
              [
                { id: 'ACTIVE', label: `Active (${metrics.inTransitCount + metrics.arrivedCount})` },
                { id: 'IN_TRANSIT', label: `In Transit (${metrics.inTransitCount})` },
                { id: 'OVERDUE', label: `Overdue (${metrics.overdueCount})` },
                { id: 'ARRIVED', label: `Unloading (${metrics.arrivedCount})` },
                { id: 'COMPLETED', label: `Completed (${metrics.completedCount})` },
                { id: 'ALL', label: `All (${trips.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-[5px] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-white text-[#121315] font-semibold shadow-2xs'
                    : 'text-zinc-600 hover:text-[#121315]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Search & Station Filters */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search TM plate or Trip ID..."
                className="w-full sm:w-56 min-h-[38px] pl-8.5 pr-3 py-1.5 text-xs font-medium bg-[#f4f4f1] border border-[#e4e4df] rounded-md focus:outline-none focus:bg-white focus:border-[#121315]"
              />
            </div>

            <select
              value={plantFilter}
              onChange={(e) => setPlantFilter(e.target.value)}
              aria-label="Filter by RMX Plant"
              className="min-h-[38px] px-3 py-1.5 text-xs font-medium text-zinc-700 bg-white border border-[#e4e4df] rounded-md focus:outline-none focus:border-[#121315]"
            >
              <option value="ALL">All 10 RMX Plants</option>
              {RMX_PLANTS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id} · {p.name}
                </option>
              ))}
            </select>

            <select
              value={pointFilter}
              onChange={(e) => setPointFilter(e.target.value)}
              aria-label="Filter by Unloading Point"
              className="min-h-[38px] px-3 py-1.5 text-xs font-medium text-zinc-700 bg-white border border-[#e4e4df] rounded-md focus:outline-none focus:border-[#121315]"
            >
              <option value="ALL">All 5 Unloading Points</option>
              {UNLOADING_POINTS.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.id} · {u.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading ? (
          <div className="p-6 space-y-2.5">
            {[1, 2, 3, 4].map((row) => (
              <div key={row} className="h-12 bg-zinc-100 rounded-md" />
            ))}
          </div>
        ) : filteredTrips.length === 0 ? (
          <div className="px-6 py-16 text-center space-y-3">
            <h3 className="text-base font-bold text-[#121315]">
              {trips.length === 0
                ? 'Ready for continuous pour dispatch'
                : 'No trips match the active filters'}
            </h3>
            <p className="text-sm text-zinc-500 max-w-md mx-auto">
              {trips.length === 0
                ? 'Dispatch the first transit mixer from any of the 10 RMX plants or load a sample shift to inspect live transit timers and overdue alerts.'
                : 'Adjust the status tab, plant selector, or TM registration search above.'}
            </p>
            {trips.length === 0 && (
              <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => onNavigateTab('dispatch')}
                  className="min-h-[42px] px-5 py-2 text-sm font-semibold text-white bg-[#e54d2e] hover:bg-[#c93d20] rounded-md transition-colors cursor-pointer"
                >
                  Dispatch First TM
                </button>
                <button
                  type="button"
                  onClick={handleSeedDemo}
                  disabled={seeding}
                  className="min-h-[42px] px-5 py-2 text-sm font-medium text-[#121315] bg-[#f4f4f1] border border-[#d1d1ca] hover:bg-zinc-200/70 rounded-md transition-colors cursor-pointer"
                >
                  {seeding ? 'Loading Shift...' : 'Load Demo Shift'}
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#e4e4df] bg-[#fafaf8] text-[11.5px] font-semibold text-zinc-500">
                  <th className="py-3 px-5 whitespace-nowrap">TM Plate / Trip ID</th>
                  <th className="py-3 px-4 whitespace-nowrap">State</th>
                  <th className="py-3 px-4 whitespace-nowrap">Origin RMX Plant</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Volume (m³)</th>
                  <th className="py-3 px-4 whitespace-nowrap">Dispatched</th>
                  <th className="py-3 px-4 whitespace-nowrap">Elapsed / SLA Runway</th>
                  <th className="py-3 px-4 whitespace-nowrap">Unloading Point</th>
                  <th className="py-3 px-5 whitespace-nowrap">Driver / Mix Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#efefe9] text-[13.5px]">
                {filteredTrips.map((trip) => {
                  const cachedContact = contactCache[trip.id];
                  const dispatchDate = new Date(trip.dispatchMs);
                  const completedDate = trip.completedAt ? new Date(trip.completedAt) : null;

                  return (
                    <tr
                      key={trip.id}
                      className={`transition-colors duration-150 ${
                        trip.isOverdue
                          ? 'bg-red-50/75 hover:bg-red-50'
                          : trip.isWarning
                            ? 'bg-amber-50/45 hover:bg-amber-50/80'
                            : 'hover:bg-[#fafaf8]'
                      }`}
                    >
                      <td className="py-3.5 px-5 whitespace-nowrap">
                        <div className="font-mono text-[13.5px] font-bold text-[#121315] tracking-tight">
                          {trip.tmNumber}
                        </div>
                        <div className="font-mono text-[11.5px] text-zinc-500 tabular-nums">
                          {trip.tripCode}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {trip.isOverdue ? (
                          <div className="space-y-0.5">
                            <span className="text-xs font-bold text-red-700 inline-flex items-center gap-1">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              OVERDUE
                            </span>
                            <div className="font-mono text-[11px] text-red-600 tabular-nums">
                              +{trip.overdueByMin}m past limit
                            </div>
                          </div>
                        ) : trip.isWarning ? (
                          <div className="space-y-0.5">
                            <span className="text-xs font-semibold text-amber-800">
                              In Transit · Watch
                            </span>
                            <div className="text-[11px] text-amber-700">Approaching SLA</div>
                          </div>
                        ) : trip.status === 'IN_TRANSIT' ? (
                          <span className="text-xs font-semibold text-blue-700">In Transit</span>
                        ) : trip.status === 'ARRIVED' ? (
                          <div className="space-y-0.5">
                            <span className="text-xs font-semibold text-indigo-700">
                              Unloading On Site
                            </span>
                            <div className="font-mono text-[11px] text-zinc-500 tabular-nums">
                              Bay time {formatDuration(trip.unloadingMs)}
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-0.5">
                            <span className="text-xs font-semibold text-emerald-700">
                              Completed
                            </span>
                            <div className="font-mono text-[11px] text-zinc-500 tabular-nums">
                              Closed {formatShortTime(completedDate)}
                            </div>
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-bold text-[#121315]">
                          {trip.plantId}
                        </div>
                        <div className="text-xs text-zinc-500">{trip.plantName}</div>
                      </td>

                      <td className="py-3.5 px-4 text-right font-mono font-bold text-[#121315] tabular-nums whitespace-nowrap">
                        {trip.quantityM3.toFixed(1)}
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-medium text-[#121315] tabular-nums">
                          {formatShortTime(dispatchDate)}
                        </div>
                        <div className="text-[11.5px] text-zinc-500 truncate max-w-[130px]">
                          {trip.dispatcherName}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="w-28 space-y-1.5">
                          <div
                            className={`font-mono text-[13.5px] font-bold tabular-nums leading-none ${
                              trip.isOverdue
                                ? 'text-red-700'
                                : trip.isWarning
                                  ? 'text-amber-700'
                                  : 'text-[#121315]'
                            }`}
                          >
                            {formatDuration(trip.transitMs)}
                          </div>
                          <div className="w-full h-[3px] bg-zinc-200/80 rounded-full overflow-hidden">
                            <div
                              className={`h-full transition-all duration-300 ${
                                trip.isOverdue
                                  ? 'bg-red-600'
                                  : trip.isWarning
                                    ? 'bg-amber-500'
                                    : trip.status === 'COMPLETED'
                                      ? 'bg-emerald-600'
                                      : 'bg-[#121315]'
                              }`}
                              style={{ width: `${Math.max(4, trip.slaRatio)}%` }}
                            />
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {trip.unloadingPointId ? (
                          <div>
                            <div className="font-mono text-xs font-bold text-[#121315]">
                              {trip.unloadingPointId}
                            </div>
                            <div className="text-xs text-zinc-500">{trip.unloadingPointName}</div>
                          </div>
                        ) : (
                          <span className="text-xs text-zinc-400">En route</span>
                        )}
                      </td>

                      <td className="py-3.5 px-5">
                        <div className="space-y-1 max-w-[210px]">
                          {trip.hasDriverContact && (
                            <div>
                              {cachedContact !== undefined ? (
                                <span className="font-mono text-xs font-medium text-[#121315] tabular-nums">
                                  {cachedContact}
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleRevealContact(trip.id)}
                                  disabled={loadingContactId === trip.id}
                                  className="text-xs font-semibold text-[#e54d2e] hover:text-[#c93d20] inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Phone className="w-3 h-3" />
                                  <span>
                                    {loadingContactId === trip.id ? 'Loading...' : 'Driver phone'}
                                  </span>
                                </button>
                              )}
                            </div>
                          )}
                          {trip.notes ? (
                            <div className="text-xs text-zinc-500 truncate" title={trip.notes}>
                              {trip.notes}
                            </div>
                          ) : (
                            !trip.hasDriverContact && <span className="text-xs text-zinc-400">—</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Network Throughput Matrix: 10 RMX Plants & 5 Unloading Points */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-7 bg-white border border-[#e4e4df] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[#e4e4df] flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-[#121315]">10 RMX Supply Plants</h2>
              <p className="text-xs text-zinc-500">Click any plant row to filter the live board</p>
            </div>
            <span className="font-mono text-xs text-zinc-500 tabular-nums">RMX-01 – RMX-10</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#efefe9] bg-[#fafaf8] text-zinc-500 font-semibold">
                  <th className="py-2.5 px-5">Plant</th>
                  <th className="py-2.5 px-3">Output Share</th>
                  <th className="py-2.5 px-3 text-right">In Transit</th>
                  <th className="py-2.5 px-3 text-right">Trips</th>
                  <th className="py-2.5 px-5 text-right">Volume (m³)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#efefe9]">
                {plantStats.map((plant) => (
                  <tr
                    key={plant.id}
                    onClick={() => setPlantFilter(plantFilter === plant.id ? 'ALL' : plant.id)}
                    className={`cursor-pointer transition-colors ${
                      plantFilter === plant.id ? 'bg-[#e54d2e]/[0.07]' : 'hover:bg-[#fafaf8]'
                    }`}
                  >
                    <td className="py-2.5 px-5 whitespace-nowrap">
                      <span className="font-mono font-bold text-[#121315]">{plant.id}</span>
                      <span className="text-zinc-500"> · {plant.name}</span>
                    </td>
                    <td className="py-2.5 px-3 w-28">
                      <div className="w-full h-1.5 bg-[#efefe9] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#121315] rounded-full transition-all duration-300"
                          style={{ width: `${plant.totalM3 > 0 ? Math.max(8, plant.sharePct) : 0}%` }}
                        />
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#121315]">
                      {plant.inTransit}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-zinc-600">
                      {plant.dispatchedTrips}
                    </td>
                    <td className="py-2.5 px-5 text-right font-mono tabular-nums font-bold text-[#121315]">
                      {plant.totalM3.toFixed(1)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="xl:col-span-5 bg-white border border-[#e4e4df] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[#e4e4df] flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-[#121315]">5 Unloading Point Bays</h2>
              <p className="text-xs text-zinc-500">Live pump bay occupancy and placed concrete</p>
            </div>
            <span className="font-mono text-xs text-zinc-500 tabular-nums">UP-01 – UP-05</span>
          </div>
          <div className="divide-y divide-[#efefe9]">
            {pointStats.map((point) => {
              const pct = Math.min(100, (point.receivedM3 / point.targetM3) * 100);
              return (
                <div
                  key={point.id}
                  onClick={() => setPointFilter(pointFilter === point.id ? 'ALL' : point.id)}
                  className={`px-5 py-4 space-y-2.5 cursor-pointer transition-colors ${
                    pointFilter === point.id ? 'bg-[#e54d2e]/[0.07]' : 'hover:bg-[#fafaf8]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-[13.5px] font-semibold text-[#121315]">
                        <span className="font-mono font-bold">{point.id}</span> · {point.name}
                      </div>
                      <div className="text-xs text-zinc-500 mt-0.5">{point.pumpRef}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono text-[13px] font-bold text-[#121315] tabular-nums">
                        {point.receivedM3.toFixed(1)}{' '}
                        <span className="text-zinc-400 font-normal">
                          / {point.targetM3.toLocaleString()} m³
                        </span>
                      </div>
                      <div className="text-xs mt-0.5">
                        {point.unloadingNow > 0 ? (
                          <span className="font-semibold text-indigo-700">
                            {point.unloadingNow} unloading
                          </span>
                        ) : (
                          <span className="text-zinc-500">Bay open</span>
                        )}
                        <span className="text-zinc-300"> · </span>
                        <span className="font-mono text-zinc-500 tabular-nums">
                          {point.completedTrips} done
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="w-full h-1.5 bg-[#efefe9] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#121315] rounded-full transition-all duration-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* SLA & Optional Shift PIN Modal */}
      {showSlaModal && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-[#e4e4df] rounded-lg max-w-md w-full p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#121315]">
                Pour Campaign, SLA &amp; Shift PIN
              </h3>
              <button
                type="button"
                onClick={() => setShowSlaModal(false)}
                className="w-8 h-8 rounded-md text-zinc-500 hover:bg-zinc-100 flex items-center justify-center cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSla} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-700">Campaign Title</label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 text-sm border border-[#d1d1ca] rounded-md focus:outline-none focus:border-[#121315]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-700">
                  Target Pour Volume (m³)
                </label>
                <input
                  type="number"
                  required
                  min={100}
                  max={500000}
                  value={draftTarget}
                  onChange={(e) => setDraftTarget(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 font-mono text-sm border border-[#d1d1ca] rounded-md focus:outline-none focus:border-[#121315]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-700">Watch Alert (min)</label>
                  <input
                    type="number"
                    required
                    min={5}
                    max={240}
                    value={draftWarn}
                    onChange={(e) => setDraftWarn(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 font-mono text-sm border border-[#d1d1ca] rounded-md focus:outline-none focus:border-[#121315]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-700">Overdue Alert (min)</label>
                  <input
                    type="number"
                    required
                    min={10}
                    max={360}
                    value={draftOverdue}
                    onChange={(e) => setDraftOverdue(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 font-mono text-sm border border-[#d1d1ca] rounded-md focus:outline-none focus:border-[#121315]"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-[#efefe9] space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-zinc-700 flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-zinc-500" />
                    <span>Optional 4–6 Digit Shift PIN</span>
                  </label>
                  {config.pinProtected && (
                    <label className="text-xs text-zinc-600 flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={clearPin}
                        onChange={(e) => setClearPin(e.target.checked)}
                      />
                      <span>Disable PIN</span>
                    </label>
                  )}
                </div>
                {!clearPin && (
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={6}
                    value={draftPin}
                    onChange={(e) => setDraftPin(e.target.value.replace(/\D/g, ''))}
                    placeholder={
                      config.pinProtected
                        ? 'Leave blank to keep existing PIN'
                        : 'Optional — leave blank for open capture'
                    }
                    className="w-full min-h-[42px] px-3 py-2 font-mono text-sm border border-[#d1d1ca] rounded-md focus:outline-none focus:border-[#121315]"
                  />
                )}
              </div>

              {slaError && (
                <div className="p-2.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                  {slaError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSlaModal(false)}
                  className="min-h-[40px] px-4 py-2 text-sm font-medium text-zinc-600 hover:text-[#121315] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSla}
                  className="min-h-[40px] px-4 py-2 text-sm font-semibold text-white bg-[#121315] rounded-md hover:bg-zinc-800 disabled:opacity-60 cursor-pointer"
                >
                  {savingSla ? 'Saving...' : 'Save Settings'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Full-Screen Control Tower Live Counter Wallboard */}
      <WallboardOverlay
        open={wallboardOpen}
        onClose={() => setWallboardOpen(false)}
        config={config}
        nowMs={nowMs}
        streamConnected={streamConnected}
        metrics={metrics}
        activeTrips={enrichedTrips
          .filter((t) => t.status !== 'COMPLETED')
          .sort((a, b) => {
            if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
            return b.dispatchMs - a.dispatchMs;
          })}
      />
    </div>
  );
}
