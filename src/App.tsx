import { useEffect, useState } from 'react';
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

function MixFlowLogoMark({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect width="28" height="28" rx="6" fill="#E54D2E" />
      <path
        d="M6.5 18.5L10.5 9.5H14L10 18.5H6.5Z"
        fill="#FFFFFF"
      />
      <path
        d="M13 18.5L17 9.5H21.5L17.5 18.5H13Z"
        fill="#FFFFFF"
        fillOpacity="0.65"
      />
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

  useEffect(() => {
    let active = true;

    void (async () => {
      try {
        const initial = await fetchInitialState();
        if (active) {
          setConfig(initial.config);
          setTrips(initial.trips);
          setMixers(initial.mixers);
          setLoading(false);
        }
      } catch {
        if (active) setLoading(false);
      }
    })();

    const unsubscribe = subscribeLiveState(
      (next) => {
        if (!active) return;
        setConfig(next.config);
        setTrips(next.trips);
        setMixers(next.mixers);
        setLoading(false);
      },
      (connected) => {
        if (active) setStreamConnected(connected);
      },
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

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
    <div className="min-h-screen bg-[#f4f4f1] text-[#121315] flex">
      {/* Deep Basalt Architectural Left Command Rail (256px) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-[256px] bg-[#121315] text-zinc-100 shrink-0 sticky top-0 h-screen border-r border-zinc-800/80">
        <div className="h-16 px-5 border-b border-zinc-800/90 flex items-center gap-3">
          <MixFlowLogoMark className="w-6 h-6 shrink-0" />
          <span className="font-display text-[17px] font-bold tracking-[-0.02em] text-white whitespace-nowrap">
            MixFlow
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
                className={`w-full min-h-[42px] px-3 py-2 rounded-md text-[13.5px] font-medium flex items-center justify-between gap-2 transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-white text-[#121315] font-semibold'
                    : 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${active ? 'text-[#e54d2e]' : 'text-zinc-500'}`}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {countLabel && (
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      active ? 'text-[#121315]/70 font-semibold' : 'text-zinc-500'
                    }`}
                  >
                    {countLabel}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-zinc-800/90 space-y-3">
          <div className="space-y-1">
            <div className="text-[11px] text-zinc-500 font-medium">Active Station Context</div>
            <div className="text-xs font-semibold text-zinc-200 truncate">{stationContextText}</div>
            <div className="text-[11px] text-zinc-400 truncate">
              {operatorName ? `Operator: ${operatorName}` : 'Open field capture'}
            </div>
          </div>

          {config.pinProtected && (
            <button
              type="button"
              onClick={() => setShowPinModal(true)}
              className="w-full min-h-[38px] px-3 py-1.5 text-xs font-medium text-zinc-200 bg-zinc-900 border border-zinc-700 rounded-md hover:bg-zinc-800 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5 text-[#e54d2e]" />
              <span>Unlock Shift PIN</span>
            </button>
          )}
        </div>
      </aside>

      {/* Main Workspace Frame */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Crisp Single-Row Top Bar */}
        <header className="sticky top-0 z-30 h-14 lg:h-16 bg-white/95 backdrop-blur-sm border-b border-[#e4e4df] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-6">
          <div className="flex items-center gap-2.5 text-sm min-w-0">
            <span className="lg:hidden flex items-center gap-2 shrink-0">
              <MixFlowLogoMark className="w-5 h-5" />
              <span className="font-display font-bold tracking-[-0.02em] text-[#121315] whitespace-nowrap">
                MixFlow
              </span>
            </span>
            <span className="text-zinc-300 lg:hidden" aria-hidden="true">
              /
            </span>
            <span className="text-zinc-500 hidden lg:inline whitespace-nowrap text-[13px]">
              Concrete Supply Operations
            </span>
            <span className="text-zinc-300 hidden lg:inline" aria-hidden="true">
              /
            </span>
            <span className="font-display font-semibold text-[#121315] truncate text-[14px]">
              {currentTabTitle}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {activeTab !== 'dispatch' ? (
              <button
                type="button"
                onClick={() => {
                  setStationLockedByUrl(false);
                  setActiveTab('dispatch');
                }}
                className="min-h-[38px] px-4 py-1.5 text-xs font-semibold text-white bg-[#e54d2e] hover:bg-[#c93d20] rounded-md transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Dispatch TM
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setStationLockedByUrl(false);
                  setActiveTab('receive');
                }}
                className="min-h-[38px] px-4 py-1.5 text-xs font-semibold text-[#121315] bg-[#f4f4f1] border border-[#d1d1ca] hover:bg-zinc-200/70 rounded-md transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open Site Receipt
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 pb-24 lg:pb-10 max-w-[1440px] w-full mx-auto">
          {activeTab === 'control-tower' && (
            <ControlTowerView
              trips={trips}
              config={config}
              loading={loading}
              streamConnected={streamConnected}
              onNavigateTab={(tab) => setActiveTab(tab)}
              onRequirePin={() => setShowPinModal(true)}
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
            />
          )}

          {activeTab === 'fleet' && (
            <FleetAndTeamView mixers={mixers} onOpenStation={handleOpenStation} />
          )}
        </main>
      </div>

      {/* Mobile Fixed Thumb-Zone Bottom Bar (<= 15% viewport height) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#121315]/95 backdrop-blur-md border-t border-zinc-800 pb-safe">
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
                  active ? 'text-[#e54d2e]' : 'text-zinc-400'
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
      {showPinModal && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-[#e4e4df] rounded-lg max-w-sm w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#121315]">Enter Shift PIN</h3>
              <button
                type="button"
                onClick={() => setShowPinModal(false)}
                className="w-8 h-8 rounded-md text-zinc-500 hover:bg-zinc-100 flex items-center justify-center cursor-pointer"
                aria-label="Close PIN dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-600 leading-relaxed">
              This pour shift requires a numeric PIN. Enter it once to unlock dispatch and receipt
              actions on this device.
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
                className="w-full min-h-[48px] px-4 py-2.5 font-mono text-center text-lg tracking-[0.25em] border border-[#d1d1ca] rounded-md focus:outline-none focus:border-[#121315]"
              />
              {pinError && <div className="text-xs text-red-600 font-medium">{pinError}</div>}
              <button
                type="submit"
                disabled={checkingPin || pinInput.length < 4}
                className="w-full min-h-[46px] px-4 py-2.5 bg-[#121315] text-white text-sm font-semibold rounded-md hover:bg-zinc-800 disabled:opacity-50 transition-colors cursor-pointer"
              >
                {checkingPin ? 'Verifying...' : 'Unlock Device'}
              </button>
            </form>
          </div>
        </div>
      )}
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
