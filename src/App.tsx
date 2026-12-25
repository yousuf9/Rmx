import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ClipboardCheck, Factory, Lock, MapPin, Radio, Trophy, Truck } from 'lucide-react';
import { ControlTowerLockGate } from './components/ControlTowerLockGate';
import { ControlTowerView } from './components/ControlTowerView';
import { DispatcherView } from './components/DispatcherView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FleetAndTeamView } from './components/FleetAndTeamView';
import { LiveOdometer } from './components/LiveOdometer';
import { ReceiverView } from './components/ReceiverView';
import { TargetAchievedCelebration } from './components/TargetAchievedCelebration';
import {
  DEFAULT_CAMPAIGN_CONFIG,
  getPlantById,
  getPointById,
  RMX_PLANTS,
  UNLOADING_POINTS,
} from './constants/stations';
import { subscribeLiveMixers, subscribeLiveState } from './lib/api';
import type {
  ActiveTab,
  LiveAppState,
  MixerRecord,
  ProjectConfig,
  TripRecord,
} from './types/domain';

function parseUrlStation(): { tab: ActiveTab; plantId?: string; pointId?: string; locked: boolean } | null {
  const params = new URLSearchParams(window.location.search);
  const station = (params.get('station') || '').trim().toUpperCase();
  if (!station) return null;
  if (getPlantById(station)) {
    return { tab: 'dispatch', plantId: station, locked: true };
  }
  if (getPointById(station)) {
    return { tab: 'ack', pointId: station, locked: true };
  }
  if (station === 'TOWER') {
    return { tab: 'control-tower', locked: false };
  }
  return null;
}

const NAV_ITEMS: Array<{ id: ActiveTab; label: string; shortLabel: string; icon: typeof Radio }> = [
  { id: 'dispatch', label: 'Dispatch TM', shortLabel: 'Dispatch', icon: Factory },
  { id: 'ack', label: 'Ack Arrival', shortLabel: 'Ack', icon: MapPin },
  { id: 'unload', label: 'Unloading', shortLabel: 'Unload', icon: ClipboardCheck },
  { id: 'fleet', label: 'Fleet & Links', shortLabel: 'Fleet', icon: Truck },
  { id: 'control-tower', label: 'Control Tower', shortLabel: 'Tower', icon: Radio },
];

const TOWER_UNLOCK_SESSION_KEY = 'mixflow_tower_unlocked';

function safeStorageGet(key: string): string {
  try {
    return window.localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private-mode access errors
  }
}

function safeSessionGet(key: string): string {
  try {
    return window.sessionStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

function safeSessionSet(key: string, value: string): void {
  try {
    if (value) {
      window.sessionStorage.setItem(key, value);
    } else {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage quota or private-mode access errors
  }
}

function resolveInitialTab(urlStation: { tab: ActiveTab } | null, towerUnlocked: boolean): ActiveTab {
  if (urlStation?.tab) return urlStation.tab;
  const saved = safeStorageGet('mixflow_tab');
  if (saved === 'receive') return 'ack';
  if (saved === 'dispatch' || saved === 'ack' || saved === 'unload' || saved === 'fleet') {
    return saved;
  }
  if (saved === 'control-tower' && towerUnlocked) {
    return 'control-tower';
  }
  return 'dispatch';
}

function MixFlowWorkspace() {
  const urlStation = parseUrlStation();

  const [controlTowerUnlocked, setControlTowerUnlocked] = useState<boolean>(
    () => safeSessionGet(TOWER_UNLOCK_SESSION_KEY) === '1',
  );
  const [activeTab, setActiveTab] = useState<ActiveTab>(
    () => resolveInitialTab(urlStation, safeSessionGet(TOWER_UNLOCK_SESSION_KEY) === '1'),
  );
  const [selectedPlantId, setSelectedPlantId] = useState<string>(
    () => urlStation?.plantId || safeStorageGet('mixflow_plant') || 'RMX-01',
  );
  const [selectedPointId, setSelectedPointId] = useState<string>(
    () => urlStation?.pointId || safeStorageGet('mixflow_point') || 'UP-01',
  );
  const [operatorName, setOperatorName] = useState<string>(
    () => safeStorageGet('mixflow_operator'),
  );
  const [stationLockedByUrl, setStationLockedByUrl] = useState<boolean>(
    () => Boolean(urlStation?.locked),
  );

  const [trips, setTrips] = useState<TripRecord[]>([]);
  const [mixers, setMixers] = useState<MixerRecord[]>([]);
  const [config, setConfig] = useState<ProjectConfig>({
    ...DEFAULT_CAMPAIGN_CONFIG,
    pinProtected: false,
    updatedAt: null,
  });
  const [loading, setLoading] = useState(true);
  const [streamConnected, setStreamConnected] = useState(false);
  const [fatalError, setFatalError] = useState<Error | null>(null);
  const [celebrationOpen, setCelebrationOpen] = useState(true);
  const [celebrationReplayKey, setCelebrationReplayKey] = useState(0);

  useEffect(() => {
    if (!stationLockedByUrl && (activeTab !== 'control-tower' || controlTowerUnlocked)) {
      safeStorageSet('mixflow_tab', activeTab);
    }
  }, [activeTab, stationLockedByUrl, controlTowerUnlocked]);

  useEffect(() => {
    safeStorageSet('mixflow_plant', selectedPlantId);
  }, [selectedPlantId]);

  useEffect(() => {
    safeStorageSet('mixflow_point', selectedPointId);
  }, [selectedPointId]);

  useEffect(() => {
    safeStorageSet('mixflow_operator', operatorName);
  }, [operatorName]);

  const applyLiveState = (next: LiveAppState) => {
    setConfig(next.config);
    setTrips(next.trips);
    setMixers(next.mixers);
    setLoading(false);
  };

  useEffect(() => {
    let active = true;

    const unsubscribe = subscribeLiveState(
      (next) => {
        if (!active) return;
        setConfig(next.config);
        setTrips(next.trips);
        setLoading(false);
      },
      (connected) => {
        if (active) setStreamConnected(connected);
      },
      (err) => {
        if (active) setFatalError(err);
      },
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (config.shiftEpoch) {
      setMixers([]);
    }
  }, [config.shiftEpoch]);

  const needsLiveMixers = activeTab === 'dispatch' || activeTab === 'fleet';

  useEffect(() => {
    if (!needsLiveMixers) return;
    let active = true;

    const unsubscribe = subscribeLiveMixers(
      config.shiftEpoch || '',
      (nextMixers) => {
        if (active) setMixers(nextMixers);
      },
      (err) => {
        if (active) setFatalError(err);
      },
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, [needsLiveMixers, config.shiftEpoch]);

  if (fatalError) {
    throw fatalError;
  }

  const {
    activeCount,
    inTransitCount,
    arrivedCount,
    completedTrips,
    activePlantsCount,
    actualPlacedM3,
    liveDispatchedM3,
  } = useMemo(() => {
    let activeC = 0;
    let transitC = 0;
    let arrivedC = 0;
    let completedC = 0;
    let placed = 0;
    let dispatched = 0;
    const plantsSet = new Set<string>();

    for (const t of trips) {
      dispatched += t.quantityM3;
      if (t.plantId) plantsSet.add(t.plantId);
      if (t.status === 'COMPLETED') {
        placed += t.quantityM3;
        completedC += 1;
      } else {
        activeC += 1;
        if (t.status === 'IN_TRANSIT') transitC += 1;
        else if (t.status === 'ARRIVED') arrivedC += 1;
      }
    }

    return {
      activeCount: activeC,
      inTransitCount: transitC,
      arrivedCount: arrivedC,
      completedTrips: completedC,
      activePlantsCount: plantsSet.size,
      actualPlacedM3: placed,
      liveDispatchedM3: dispatched,
    };
  }, [trips]);

  const triggerCelebrationReplay = () => {
    setCelebrationReplayKey((k) => k + 1);
    setCelebrationOpen(true);
  };

  const handleOpenStation = (stationId: string) => {
    if (getPlantById(stationId)) {
      setSelectedPlantId(stationId);
      setStationLockedByUrl(false);
      setActiveTab('dispatch');
    } else if (getPointById(stationId)) {
      setSelectedPointId(stationId);
      setStationLockedByUrl(false);
      setActiveTab('ack');
    }
  };

  const currentTabTitle = NAV_ITEMS.find((n) => n.id === activeTab)?.label ?? 'Dispatch TM';
  const stationContextText =
    activeTab === 'dispatch'
      ? `${selectedPlantId} · ${getPlantById(selectedPlantId)?.name ?? ''}`
      : activeTab === 'ack' || activeTab === 'unload'
        ? `${selectedPointId} · ${getPointById(selectedPointId)?.name ?? ''}`
        : `${RMX_PLANTS.length} RMX Plants · ${UNLOADING_POINTS.length === 1 ? UNLOADING_POINTS[0].name : `${UNLOADING_POINTS.length} Unloading Points`}`;

  return (
    <div className="min-h-screen bg-[#f3f6fb] text-[#071936] flex">
      {/* Adani Deep Navy Architectural Command Rail (256px) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-[256px] bg-[#071936] text-blue-50 shrink-0 sticky top-0 h-screen border-r border-[#14305c]">
        {/* Signature Adani Tricolor Spectrum Bar */}
        <div className="h-[3px] w-full bg-adani-spectrum shrink-0" aria-hidden="true" />

        <div className="h-16 px-4 border-b border-white/10 flex items-center gap-3">
          <div className="h-10 w-12 bg-[#f5f5f5] border border-white/15 rounded-md overflow-hidden flex items-center justify-center shrink-0">
            <img
              src="/assets/aistudio/images_ea3c5bd5.jpg"
              alt="Adani Cement logo"
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain"
            />
          </div>
          <span className="font-display text-[17px] font-bold tracking-[-0.02em] text-white whitespace-nowrap">
            Adani Cement
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const countLabel =
              item.id === 'control-tower'
                ? controlTowerUnlocked && activeCount > 0
                  ? String(activeCount)
                  : null
                : item.id === 'unload' && arrivedCount > 0
                  ? String(arrivedCount)
                  : (item.id === 'dispatch' || item.id === 'ack') && inTransitCount > 0
                    ? String(inTransitCount)
                    : null;
            const showTowerLock = item.id === 'control-tower' && !controlTowerUnlocked;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setStationLockedByUrl(false);
                  setActiveTab(item.id);
                }}
                className={`relative w-full min-h-[42px] px-3 py-2 rounded-md text-[13.5px] font-medium flex items-center justify-between gap-2 transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                  active
                    ? 'text-[#071936] font-semibold'
                    : 'text-blue-200/75 hover:bg-white/[0.07] hover:text-white'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="adaniSidebarActive"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                    className="absolute inset-0 bg-white rounded-md shadow-xs"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10 flex items-center gap-3 min-w-0">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${active ? 'text-[#0b74b0]' : 'text-blue-300/65'}`}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {showTowerLock ? (
                  <Lock
                    className={`relative z-10 w-3.5 h-3.5 shrink-0 ${
                      active ? 'text-[#0b74b0]' : 'text-blue-300/65'
                    }`}
                    aria-label="Password locked"
                  />
                ) : (
                  countLabel && (
                    <span
                      className={`relative z-10 font-mono text-[11px] tabular-nums ${
                        active ? 'text-[#0b74b0] font-bold' : 'text-blue-300/70'
                      }`}
                    >
                      {countLabel}
                    </span>
                  )
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/10 space-y-3 bg-[#06152e]">
          <div className="grid grid-cols-2 gap-2 pb-2.5 border-b border-white/10">
            <div>
              <div className="text-[10.5px] text-emerald-300/80 font-medium">Total Unloaded</div>
              <div className="font-mono text-sm font-bold text-white tabular-nums">
                {actualPlacedM3.toFixed(1)} m³
              </div>
            </div>
            <div>
              <div className="text-[10.5px] text-sky-300/80 font-medium">Live Dispatched</div>
              <div className="font-mono text-sm font-bold text-sky-300 tabular-nums">
                {liveDispatchedM3.toFixed(1)} m³
              </div>
            </div>
          </div>
          <div className="space-y-1">
            <div className="text-[11px] text-blue-300/60 font-medium">Active Station Context</div>
            <div className="text-xs font-semibold text-white truncate">{stationContextText}</div>
            <div className="text-[11px] text-blue-200/70 truncate">
              {operatorName ? `Operator: ${operatorName}` : 'Shared Live Sync'}
            </div>
          </div>
          <button
            type="button"
            onClick={triggerCelebrationReplay}
            className="w-full min-h-[38px] px-3 py-2 rounded-md bg-white/10 hover:bg-white/16 border border-white/15 text-xs font-semibold text-amber-200 flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Trophy className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            <span>Target Celebration</span>
          </button>
        </div>
      </aside>

      {/* Main Workspace Frame */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Crisp Single-Row Executive Top Bar */}
        <header className="sticky top-0 z-30 h-14 lg:h-16 bg-white/95 backdrop-blur-sm border-b border-[#dce4f0] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 text-sm min-w-0">
            <span className="lg:hidden flex items-center gap-2 shrink-0">
              <div className="h-9 w-11 bg-[#f5f5f5] border border-[#dce4f0] rounded-md overflow-hidden flex items-center justify-center shrink-0">
                <img
                  src="/assets/aistudio/images_ea3c5bd5.jpg"
                  alt="Adani Cement logo"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              </div>
              <span className="font-display font-bold tracking-[-0.02em] text-[#071936] whitespace-nowrap">
                Adani Cement
              </span>
            </span>
            <span className="text-slate-300 lg:hidden" aria-hidden="true">
              /
            </span>
            <span className="text-slate-500 hidden xl:inline whitespace-nowrap text-[13px]">
              MixFlow RMX Supply Operations
            </span>
            <span className="text-slate-300 hidden xl:inline" aria-hidden="true">
              /
            </span>
            <span className="font-display font-semibold text-[#071936] truncate text-[14px]">
              {currentTabTitle}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden md:flex items-center gap-3.5 px-3 py-1.5 bg-[#f3f6fb] border border-[#dce4f0] rounded-md text-xs">
              <div className="flex items-baseline gap-1.5 whitespace-nowrap">
                <span className="text-slate-500 font-medium">Unloaded Qty:</span>
                <LiveOdometer
                  value={actualPlacedM3}
                  decimals={1}
                  className="font-mono font-bold text-emerald-700"
                />
                <span className="font-mono text-[11px] font-semibold text-emerald-700">m³</span>
              </div>
              <span className="text-slate-300" aria-hidden="true">
                |
              </span>
              <div className="flex items-baseline gap-1.5 whitespace-nowrap">
                <span className="text-slate-500 font-medium">Live Qty:</span>
                <LiveOdometer
                  value={liveDispatchedM3}
                  decimals={1}
                  className="font-mono font-bold text-[#0b74b0]"
                />
                <span className="font-mono text-[11px] font-semibold text-[#0b74b0]">m³</span>
              </div>
            </div>
            {activeTab !== 'dispatch' ? (
              <motion.button
                type="button"
                whileTap={{ scale: 0.97 }}
                onClick={() => {
                  setStationLockedByUrl(false);
                  setActiveTab('dispatch');
                }}
                className="min-h-[38px] px-4 py-1.5 text-xs font-semibold text-white bg-adani-spectrum hover:brightness-110 rounded-md transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
              >
                Dispatch TM
              </motion.button>
            ) : (
              <motion.button
                type="button"
                whileTap={{ scale: 0.97 }}
                onClick={() => {
                  setStationLockedByUrl(false);
                  setActiveTab('ack');
                }}
                className="min-h-[38px] px-4 py-1.5 text-xs font-semibold text-[#071936] bg-[#f3f6fb] border border-[#c6d4e8] hover:bg-[#e7effa] rounded-md transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open Ack Arrival
              </motion.button>
            )}

            <div className="h-10 w-12 sm:h-11 sm:w-14 bg-[#f5f5f5] border border-[#dce4f0] rounded-md overflow-hidden flex items-center justify-center shrink-0">
              <img
                src="/assets/aistudio/images_ea3c5bd5.jpg"
                alt="Adani Cement logo"
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain"
              />
            </div>
          </div>
        </header>

        <div className="md:hidden bg-white border-b border-[#dce4f0] px-4 py-1.5 flex items-center justify-between gap-2 text-[11.5px]">
          <div className="flex items-baseline gap-1.5 whitespace-nowrap">
            <span className="text-slate-500 font-medium">Unloaded:</span>
            <LiveOdometer
              value={actualPlacedM3}
              decimals={1}
              className="font-mono font-bold text-emerald-700"
            />
            <span className="font-mono font-semibold text-emerald-700">m³</span>
          </div>
          <div className="flex items-baseline gap-1.5 whitespace-nowrap">
            <span className="text-slate-500 font-medium">Live:</span>
            <LiveOdometer
              value={liveDispatchedM3}
              decimals={1}
              className="font-mono font-bold text-[#0b74b0]"
            />
            <span className="font-mono font-semibold text-[#0b74b0]">m³</span>
          </div>
          <button
            type="button"
            onClick={triggerCelebrationReplay}
            aria-label="Open target celebration"
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#071936] text-amber-300 font-semibold text-[11px] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Trophy className="w-3 h-3" />
            <span>Milestone</span>
          </button>
        </div>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 pb-24 lg:pb-10 max-w-[1440px] w-full mx-auto">
          {!loading && !streamConnected && (
            <div className="mb-4 px-4 py-2.5 bg-amber-50 border border-amber-200 rounded-md flex items-center justify-between gap-3 text-xs text-amber-950">
              <div className="flex items-center gap-2 font-medium">
                <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse shrink-0" />
                <span>
                  Reconnecting to shared live sync — showing latest cached pour data in the meantime.
                </span>
              </div>
            </div>
          )}
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            >
              {activeTab === 'control-tower' &&
                (controlTowerUnlocked ? (
                  <ControlTowerView
                    trips={trips}
                    config={config}
                    loading={loading}
                    streamConnected={streamConnected}
                    onNavigateTab={(tab) => setActiveTab(tab)}
                    onSyncState={applyLiveState}
                    onLockTower={() => {
                      safeSessionSet(TOWER_UNLOCK_SESSION_KEY, '');
                      setControlTowerUnlocked(false);
                      setActiveTab('dispatch');
                    }}
                  />
                ) : (
                  <ControlTowerLockGate
                    onUnlock={() => {
                      safeSessionSet(TOWER_UNLOCK_SESSION_KEY, '1');
                      setControlTowerUnlocked(true);
                    }}
                    onReturnToDispatch={() => {
                      setStationLockedByUrl(false);
                      setActiveTab('dispatch');
                    }}
                  />
                ))}

              {activeTab === 'dispatch' && (
                <DispatcherView
                  selectedPlantId={selectedPlantId}
                  stationLockedByUrl={stationLockedByUrl}
                  onSelectPlant={setSelectedPlantId}
                  operatorName={operatorName}
                  onChangeOperatorName={setOperatorName}
                  trips={trips}
                  mixers={mixers}
                />
              )}

              {(activeTab === 'ack' || activeTab === 'unload') && (
                <ReceiverView
                  mode={activeTab}
                  selectedPointId={selectedPointId}
                  stationLockedByUrl={stationLockedByUrl}
                  onSelectPoint={setSelectedPointId}
                  operatorName={operatorName}
                  onChangeOperatorName={setOperatorName}
                  trips={trips}
                  config={config}
                  onSwitchTab={(tab) => setActiveTab(tab)}
                />
              )}

              {activeTab === 'fleet' && (
                <FleetAndTeamView mixers={mixers} trips={trips} onOpenStation={handleOpenStation} />
              )}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* Mobile Fixed Thumb-Zone Bottom Bar (<= 15% viewport height) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#071936]/96 backdrop-blur-md border-t border-[#14305c] pb-safe">
        <div className="h-[2px] w-full bg-adani-spectrum" aria-hidden="true" />
        <div className="grid grid-cols-5 items-center h-16">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const showTowerLock = item.id === 'control-tower' && !controlTowerUnlocked;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setStationLockedByUrl(false);
                  setActiveTab(item.id);
                }}
                className={`min-h-[48px] flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                  active ? 'text-[#38bdf8]' : 'text-blue-200/60'
                }`}
              >
                <span className="relative inline-flex">
                  <Icon className="w-[20px] h-[20px]" />
                  {showTowerLock && (
                    <Lock className="w-2.5 h-2.5 text-amber-300 absolute -top-0.5 -right-2" />
                  )}
                </span>
                <span className="text-[10.5px] font-semibold tracking-tight leading-none">
                  {item.shortLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Futuristic Target Achieved Celebration (auto-launches on page load) */}
      <TargetAchievedCelebration
        open={celebrationOpen}
        replayKey={celebrationReplayKey}
        onClose={() => setCelebrationOpen(false)}
        onReplay={triggerCelebrationReplay}
        completedTrips={completedTrips}
        activePlantsCount={activePlantsCount}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MixFlowWorkspace />
    </ErrorBoundary>
  );
}
