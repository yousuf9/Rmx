import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ClipboardCheck, Factory, Lock, Radio, Truck, X } from 'lucide-react';
import { ControlTowerView } from './components/ControlTowerView';
import { DispatcherView } from './components/DispatcherView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FleetAndTeamView } from './components/FleetAndTeamView';
import { ReceiverView } from './components/ReceiverView';
import {
  DEFAULT_CAMPAIGN_CONFIG,
  getPlantById,
  getPointById,
} from './constants/stations';
import {
  fetchInitialState,
  setClientShiftPin,
  subscribeLiveState,
  verifyShiftPin,
} from './lib/api';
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
    return { tab: 'receive', pointId: station, locked: true };
  }
  if (station === 'TOWER') {
    return { tab: 'control-tower', locked: false };
  }
  return null;
}

const NAV_ITEMS: Array<{ id: ActiveTab; label: string; shortLabel: string; icon: typeof Radio }> = [
  { id: 'control-tower', label: 'Control Tower', shortLabel: 'Tower', icon: Radio },
  { id: 'dispatch', label: 'Plant Dispatch', shortLabel: 'Dispatch', icon: Factory },
  { id: 'receive', label: 'Site Receipt', shortLabel: 'Receive', icon: ClipboardCheck },
  { id: 'fleet', label: 'Fleet & Links', shortLabel: 'Fleet', icon: Truck },
];

function AdaniCementEmblem({ className = 'w-7 h-7' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id="adaniEmblemBg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#0B74B0" />
          <stop offset="52%" stopColor="#75479C" />
          <stop offset="100%" stopColor="#BD3861" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="7" fill="url(#adaniEmblemBg)" />
      {/* Precision geometric concrete flow chevrons */}
      <path
        d="M7.5 22.5L13.5 9.5H17.2L11.2 22.5H7.5Z"
        fill="#FFFFFF"
      />
      <path
        d="M14.8 22.5L20.8 9.5H24.5L18.5 22.5H14.8Z"
        fill="#FFFFFF"
        fillOpacity="0.72"
      />
      <circle cx="22.8" cy="20.6" r="2" fill="#FFFFFF" />
    </svg>
  );
}

function MixFlowWorkspace() {
  const urlStation = parseUrlStation();

  const [activeTab, setActiveTab] = useState<ActiveTab>(
    () => urlStation?.tab || (window.localStorage.getItem('mixflow_tab') as ActiveTab) || 'control-tower',
  );
  const [selectedPlantId, setSelectedPlantId] = useState<string>(
    () => urlStation?.plantId || window.localStorage.getItem('mixflow_plant') || 'RMX-01',
  );
  const [selectedPointId, setSelectedPointId] = useState<string>(
    () => urlStation?.pointId || window.localStorage.getItem('mixflow_point') || 'UP-01',
  );
  const [operatorName, setOperatorName] = useState<string>(
    () => window.localStorage.getItem('mixflow_operator') || '',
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

  const [showPinModal, setShowPinModal] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [checkingPin, setCheckingPin] = useState(false);

  useEffect(() => {
    const savedPin = window.localStorage.getItem('mixflow_shift_pin') || '';
    if (savedPin) setClientShiftPin(savedPin);
  }, []);

  useEffect(() => {
    if (!stationLockedByUrl) {
      window.localStorage.setItem('mixflow_tab', activeTab);
    }
  }, [activeTab, stationLockedByUrl]);

  useEffect(() => {
    window.localStorage.setItem('mixflow_plant', selectedPlantId);
  }, [selectedPlantId]);

  useEffect(() => {
    window.localStorage.setItem('mixflow_point', selectedPointId);
  }, [selectedPointId]);

  useEffect(() => {
    window.localStorage.setItem('mixflow_operator', operatorName);
  }, [operatorName]);

  const applyLiveState = (next: LiveAppState) => {
    setConfig(next.config);
    setTrips(next.trips);
    setMixers(next.mixers);
    setLoading(false);
  };

  useEffect(() => {
    let active = true;

    const refreshSnapshot = async () => {
      try {
        const snapshot = await fetchInitialState();
        if (active) {
          applyLiveState(snapshot);
        }
      } catch {
        if (active) setLoading(false);
      }
    };

    void refreshSnapshot();

    const unsubscribe = subscribeLiveState(
      (next) => {
        if (!active) return;
        applyLiveState(next);
      },
      (connected) => {
        if (active) setStreamConnected(connected);
      },
    );

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void refreshSnapshot();
      }
    };
    window.addEventListener('focus', onVisibilityOrFocus);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);

    const pollIntervalMs = streamConnected ? 10_000 : 3_000;
    const pollTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshSnapshot();
      }
    }, pollIntervalMs);

    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener('focus', onVisibilityOrFocus);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      window.clearInterval(pollTimer);
    };
  }, [streamConnected]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const snapshot = await fetchInitialState();
        if (active) applyLiveState(snapshot);
      } catch {
        // ignore transient refresh failure
      }
    })();
    return () => {
      active = false;
    };
  }, [activeTab]);

  const activeCount = trips.filter((t) => t.status !== 'COMPLETED').length;
  const inTransitCount = trips.filter((t) => t.status === 'IN_TRANSIT').length;
  const arrivedCount = trips.filter((t) => t.status === 'ARRIVED').length;

  const handleOpenStation = (stationId: string) => {
    if (getPlantById(stationId)) {
      setSelectedPlantId(stationId);
      setStationLockedByUrl(false);
      setActiveTab('dispatch');
    } else if (getPointById(stationId)) {
      setSelectedPointId(stationId);
      setStationLockedByUrl(false);
      setActiveTab('receive');
    }
  };

  const handleSubmitPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setCheckingPin(true);
    setPinError(null);
    try {
      const ok = await verifyShiftPin(pinInput);
      if (ok) {
        setClientShiftPin(pinInput.trim());
        window.localStorage.setItem('mixflow_shift_pin', pinInput.trim());
        setPinInput('');
        setShowPinModal(false);
      } else {
        setPinError('Incorrect Shift PIN. Check with the Control Tower.');
      }
    } catch {
      setPinError('Unable to verify PIN right now.');
    } finally {
      setCheckingPin(false);
    }
  };

  const currentTabTitle = NAV_ITEMS.find((n) => n.id === activeTab)?.label ?? 'Control Tower';
  const stationContextText =
    activeTab === 'dispatch'
      ? `${selectedPlantId} · ${getPlantById(selectedPlantId)?.name ?? ''}`
      : activeTab === 'receive'
        ? `${selectedPointId} · ${getPointById(selectedPointId)?.name ?? ''}`
        : '10 RMX Plants · 5 Unloading Points';

  return (
    <div className="min-h-screen bg-[#f3f6fb] text-[#071936] flex">
      {/* Adani Deep Navy Architectural Command Rail (256px) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-[256px] bg-[#071936] text-blue-50 shrink-0 sticky top-0 h-screen border-r border-[#14305c]">
        {/* Signature Adani Tricolor Spectrum Bar */}
        <div className="h-[3px] w-full bg-adani-spectrum shrink-0" aria-hidden="true" />

        <div className="h-16 px-5 border-b border-white/10 flex items-center gap-3">
          <AdaniCementEmblem className="w-7 h-7 shrink-0" />
          <span className="font-display text-[17px] font-bold tracking-[-0.02em] text-white whitespace-nowrap">
            Adani Cement
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const countLabel =
              item.id === 'control-tower' && activeCount > 0
                ? String(activeCount)
                : item.id === 'receive' && arrivedCount > 0
                  ? String(arrivedCount)
                  : item.id === 'dispatch' && inTransitCount > 0
                    ? String(inTransitCount)
                    : null;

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
                {countLabel && (
                  <span
                    className={`relative z-10 font-mono text-[11px] tabular-nums ${
                      active ? 'text-[#0b74b0] font-bold' : 'text-blue-300/70'
                    }`}
                  >
                    {countLabel}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/10 space-y-3 bg-[#06152e]">
          <div className="space-y-1">
            <div className="text-[11px] text-blue-300/60 font-medium">Active Station Context</div>
            <div className="text-xs font-semibold text-white truncate">{stationContextText}</div>
            <div className="text-[11px] text-blue-200/70 truncate">
              {operatorName ? `Operator: ${operatorName}` : 'Open field capture'}
            </div>
          </div>

          {config.pinProtected && (
            <button
              type="button"
              onClick={() => setShowPinModal(true)}
              className="w-full min-h-[38px] px-3 py-1.5 text-xs font-medium text-blue-100 bg-white/[0.06] border border-white/15 rounded-md hover:bg-white/[0.12] transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5 text-[#38bdf8]" />
              <span>Unlock Shift PIN</span>
            </button>
          )}
        </div>
      </aside>

      {/* Main Workspace Frame */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Crisp Single-Row Executive Top Bar */}
        <header className="sticky top-0 z-30 h-14 lg:h-16 bg-white/95 backdrop-blur-sm border-b border-[#dce4f0] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-6">
          <div className="flex items-center gap-2.5 text-sm min-w-0">
            <span className="lg:hidden flex items-center gap-2 shrink-0">
              <AdaniCementEmblem className="w-6 h-6" />
              <span className="font-display font-bold tracking-[-0.02em] text-[#071936] whitespace-nowrap">
                Adani Cement
              </span>
            </span>
            <span className="text-slate-300 lg:hidden" aria-hidden="true">
              /
            </span>
            <span className="text-slate-500 hidden lg:inline whitespace-nowrap text-[13px]">
              MixFlow RMX Supply Operations
            </span>
            <span className="text-slate-300 hidden lg:inline" aria-hidden="true">
              /
            </span>
            <span className="font-display font-semibold text-[#071936] truncate text-[14px]">
              {currentTabTitle}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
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
                  setActiveTab('receive');
                }}
                className="min-h-[38px] px-4 py-1.5 text-xs font-semibold text-[#071936] bg-[#f3f6fb] border border-[#c6d4e8] hover:bg-[#e7effa] rounded-md transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open Site Receipt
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

        <main className="flex-1 p-4 sm:p-6 lg:p-8 pb-24 lg:pb-10 max-w-[1440px] w-full mx-auto">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            >
              {activeTab === 'control-tower' && (
                <ControlTowerView
                  trips={trips}
                  config={config}
                  loading={loading}
                  streamConnected={streamConnected}
                  onNavigateTab={(tab) => setActiveTab(tab)}
                  onRequirePin={() => setShowPinModal(true)}
                  onSyncState={applyLiveState}
                />
              )}

              {activeTab === 'dispatch' && (
                <DispatcherView
                  selectedPlantId={selectedPlantId}
                  stationLockedByUrl={stationLockedByUrl}
                  onSelectPlant={setSelectedPlantId}
                  operatorName={operatorName}
                  onChangeOperatorName={setOperatorName}
                  trips={trips}
                  mixers={mixers}
                  onRequirePin={() => setShowPinModal(true)}
                  onSyncState={applyLiveState}
                />
              )}

              {activeTab === 'receive' && (
                <ReceiverView
                  selectedPointId={selectedPointId}
                  stationLockedByUrl={stationLockedByUrl}
                  onSelectPoint={setSelectedPointId}
                  operatorName={operatorName}
                  onChangeOperatorName={setOperatorName}
                  trips={trips}
                  config={config}
                  onRequirePin={() => setShowPinModal(true)}
                  onSyncState={applyLiveState}
                />
              )}

              {activeTab === 'fleet' && (
                <FleetAndTeamView mixers={mixers} onOpenStation={handleOpenStation} />
              )}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* Mobile Fixed Thumb-Zone Bottom Bar (<= 15% viewport height) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#071936]/96 backdrop-blur-md border-t border-[#14305c] pb-safe">
        <div className="h-[2px] w-full bg-adani-spectrum" aria-hidden="true" />
        <div className="grid grid-cols-4 items-center h-16">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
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
                <Icon className="w-[20px] h-[20px]" />
                <span className="text-[10.5px] font-semibold tracking-tight leading-none">
                  {item.shortLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Optional Shift PIN Modal */}
      <AnimatePresence>
        {showPinModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 bg-[#071936]/65 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="bg-white border border-[#dce4f0] rounded-lg max-w-sm w-full overflow-hidden shadow-xl"
            >
              <div className="h-[3px] w-full bg-adani-spectrum" aria-hidden="true" />
              <div className="p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-bold text-[#071936]">Enter Shift PIN</h3>
                  <button
                    type="button"
                    onClick={() => setShowPinModal(false)}
                    className="w-8 h-8 rounded-md text-slate-500 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                    aria-label="Close PIN dialog"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  This pour shift requires a numeric PIN. Enter it once to unlock dispatch and
                  receipt actions on this device.
                </p>
                <form onSubmit={handleSubmitPin} className="space-y-3">
                  <input
                    type="password"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={6}
                    required
                    autoFocus
                    value={pinInput}
                    onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
                    placeholder="4–6 digit PIN"
                    className="w-full min-h-[48px] px-4 py-2.5 font-mono text-center text-lg tracking-[0.25em] border border-[#c6d4e8] rounded-md focus:outline-none focus:border-[#0b74b0]"
                  />
                  {pinError && <div className="text-xs text-[#bd3861] font-medium">{pinError}</div>}
                  <button
                    type="submit"
                    disabled={checkingPin || pinInput.length < 4}
                    className="w-full min-h-[46px] px-4 py-2.5 bg-[#071936] text-white text-sm font-semibold rounded-md hover:bg-[#0e2750] disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {checkingPin ? 'Verifying...' : 'Unlock Device'}
                  </button>
                </form>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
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
