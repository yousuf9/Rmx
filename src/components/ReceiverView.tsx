import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, CheckCircle2, MapPin, Search, Trash2, Truck } from 'lucide-react';
import {
  formatDuration,
  formatShortTime,
  getPointById,
  UNLOADING_POINTS,
} from '../constants/stations';
import { acknowledgeArrival, completeUnloading, deleteTrip, fetchInitialState } from '../lib/api';
import type { LiveAppState, ProjectConfig, TripRecord } from '../types/domain';

interface ReceiverViewProps {
  selectedPointId: string;
  stationLockedByUrl: boolean;
  onSelectPoint: (pointId: string) => void;
  operatorName: string;
  onChangeOperatorName: (name: string) => void;
  trips: TripRecord[];
  config: ProjectConfig;
  onRequirePin: () => void;
  onSyncState: (state: LiveAppState) => void;
}

export function ReceiverView({
  selectedPointId,
  stationLockedByUrl,
  onSelectPoint,
  operatorName,
  onChangeOperatorName,
  trips,
  config,
  onRequirePin,
  onSyncState,
}: ReceiverViewProps) {
  const [searchTm, setSearchTm] = useState('');
  const [selectedInboundId, setSelectedInboundId] = useState<string | null>(null);
  const [selectedArrivedId, setSelectedArrivedId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const activePoint = getPointById(selectedPointId) || UNLOADING_POINTS[0];
  const overdueMs = config.overdueMinutes * 60_000;

  const inboundTrips = useMemo(() => {
    const q = searchTm.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    return trips
      .filter((t) => t.status === 'IN_TRANSIT')
      .filter((t) => {
        if (!q) return true;
        const tmClean = t.tmId.toLowerCase();
        const codeClean = t.tripCode.toLowerCase().replace(/[^a-z0-9]/g, '');
        return tmClean.includes(q) || codeClean.includes(q);
      })
      .sort((a, b) => Date.parse(a.dispatchedAt) - Date.parse(b.dispatchedAt));
  }, [trips, searchTm]);

  const arrivedAtPoint = useMemo(() => {
    return trips
      .filter((t) => t.status === 'ARRIVED' && t.unloadingPointId === activePoint.id)
      .sort((a, b) => Date.parse(a.arrivedAt || '') - Date.parse(b.arrivedAt || ''));
  }, [trips, activePoint.id]);

  const completedAtPoint = useMemo(() => {
    return trips
      .filter((t) => t.status === 'COMPLETED' && t.unloadingPointId === activePoint.id)
      .sort((a, b) => Date.parse(b.completedAt || '') - Date.parse(a.completedAt || ''));
  }, [trips, activePoint.id]);

  const selectedInboundTrip = useMemo(() => {
    if (!selectedInboundId) {
      return inboundTrips.length === 1 && searchTm.trim() ? inboundTrips[0] : null;
    }
    return inboundTrips.find((t) => t.id === selectedInboundId) ?? null;
  }, [inboundTrips, selectedInboundId, searchTm]);

  const selectedArrivedTrip = useMemo(() => {
    if (!selectedArrivedId) return arrivedAtPoint[0] ?? null;
    return arrivedAtPoint.find((t) => t.id === selectedArrivedId) ?? arrivedAtPoint[0] ?? null;
  }, [arrivedAtPoint, selectedArrivedId]);

  const pointDeliveredM3 = useMemo(() => {
    return completedAtPoint.reduce((sum, t) => sum + t.quantityM3, 0);
  }, [completedAtPoint]);

  const handleAcknowledgeArrival = async (trip: TripRecord) => {
    setBusyAction(`arrive-${trip.id}`);
    setFeedback(null);
    try {
      const result = await acknowledgeArrival({
        tripId: trip.id,
        pointId: activePoint.id,
        receiverName: operatorName || `${activePoint.id} Receiver`,
      });
      if (result.state) {
        onSyncState(result.state);
      } else {
        const fresh = await fetchInitialState().catch(() => null);
        if (fresh) onSyncState(fresh);
      }
      setSearchTm('');
      setSelectedInboundId(null);
      setSelectedArrivedId(trip.id);
      setFeedback({
        type: 'success',
        text: `Arrival confirmed for ${trip.tmNumber} (${trip.tripCode}) at ${activePoint.id}. Moved into unloading bay.`,
      });
    } catch (err) {
      const e = err as Error & { code?: string };
      if (e.code === 'PIN_REQUIRED') {
        onRequirePin();
      } else {
        setFeedback({
          type: 'error',
          text: e.message || 'Failed to acknowledge arrival.',
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleCompleteUnloading = async (trip: TripRecord) => {
    setBusyAction(`complete-${trip.id}`);
    setFeedback(null);
    try {
      const result = await completeUnloading(trip.id);
      if (result.state) {
        onSyncState(result.state);
      } else {
        const fresh = await fetchInitialState().catch(() => null);
        if (fresh) onSyncState(fresh);
      }
      setSelectedArrivedId(null);
      setFeedback({
        type: 'success',
        text: `Unloading completed for ${trip.tmNumber} (${trip.quantityM3.toFixed(1)} m³ placed). Trip closed and mixer released for dispatch from any plant.`,
      });
    } catch (err) {
      const e = err as Error & { code?: string };
      if (e.code === 'PIN_REQUIRED') {
        onRequirePin();
      } else {
        setFeedback({
          type: 'error',
          text: e.message || 'Failed to complete unloading.',
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteTrip = async (trip: TripRecord) => {
    setBusyAction(`delete-${trip.id}`);
    setFeedback(null);
    try {
      const result = await deleteTrip(trip.id);
      if (result.state) {
        onSyncState(result.state);
      } else {
        const fresh = await fetchInitialState().catch(() => null);
        if (fresh) onSyncState(fresh);
      }
      if (selectedInboundId === trip.id) setSelectedInboundId(null);
      if (selectedArrivedId === trip.id) setSelectedArrivedId(null);
      setFeedback({
        type: 'success',
        text: `Deleted entry ${trip.tmNumber} (${trip.tripCode}).`,
      });
    } catch (err) {
      const e = err as Error & { code?: string };
      if (e.code === 'PIN_REQUIRED') {
        onRequirePin();
      } else {
        setFeedback({
          type: 'error',
          text: e.message || 'Failed to delete entry.',
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Adani Cement Unloading Point Identity Banner */}
      <section className="relative bg-[#071936] text-blue-50 rounded-lg border border-[#14305c] overflow-hidden shadow-xs">
        <img
          src="/src/assets/images/adani_site_unloading_1796709445060.jpg"
          alt="Concrete transit mixer discharging concrete into a hydraulic boom pump on a reinforced foundation raft"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover object-center opacity-45 pointer-events-none select-none"
        />
        <div
          className="absolute inset-0 bg-gradient-to-r from-[#071936]/96 via-[#071936]/86 to-[#071936]/60 pointer-events-none"
          aria-hidden="true"
        />
        <div className="relative z-10 h-[3px] w-full bg-adani-spectrum" aria-hidden="true" />

        <div className="relative z-10 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs text-purple-200/95 font-medium">
              <MapPin className="w-3.5 h-3.5 text-purple-300" />
              <span>
                {stationLockedByUrl
                  ? 'Unloading Point Auto-Identified via Station Link'
                  : 'Adani Site Receipt & Unloading Bay'}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-[-0.02em]">
              <span className="font-mono text-sky-300">{activePoint.id}</span> · {activePoint.name}
            </h1>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-blue-200/85">
              <span>{activePoint.pumpRef}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-white font-semibold tabular-nums">
                {pointDeliveredM3.toFixed(1)} / {activePoint.targetM3.toLocaleString()} m³ placed
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-purple-200 font-semibold tabular-nums">
                {arrivedAtPoint.length} unloading now
              </span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2 shrink-0">
            {!stationLockedByUrl && (
              <div>
                <label
                  htmlFor="point-switch"
                  className="block text-[11px] font-medium text-blue-200/80 mb-1"
                >
                  Unloading Point
                </label>
                <select
                  id="point-switch"
                  value={activePoint.id}
                  onChange={(e) => {
                    onSelectPoint(e.target.value);
                    setSelectedArrivedId(null);
                  }}
                  className="min-h-[40px] px-3 py-1.5 text-xs font-medium bg-[#0b2349]/90 border border-white/20 rounded-md text-white focus:outline-none focus:border-sky-300"
                >
                  {UNLOADING_POINTS.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.id} · {u.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label
                htmlFor="receiver-name"
                className="block text-[11px] font-medium text-blue-200/80 mb-1"
              >
                Receiver Name
              </label>
              <input
                id="receiver-name"
                type="text"
                maxLength={40}
                value={operatorName}
                onChange={(e) => onChangeOperatorName(e.target.value)}
                placeholder="Optional"
                className="w-full sm:w-36 min-h-[40px] px-3 py-1.5 text-xs font-medium bg-[#0b2349]/90 border border-white/20 rounded-md text-white placeholder:text-blue-200/50 focus:outline-none focus:border-sky-300"
              />
            </div>
          </div>
        </div>
      </section>

      <AnimatePresence>
        {feedback && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className={`px-5 py-3.5 rounded-lg border text-sm flex items-start justify-between gap-3 ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                : 'bg-rose-50 border-rose-200 text-rose-950'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {feedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-[#bd3861] shrink-0 mt-0.5" />
              )}
              <span>{feedback.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-xs font-semibold underline shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Lane 1: Inbound Arrival Verification */}
        <section className="lg:col-span-6 bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
          <div className="p-5 border-b border-[#dce4f0] space-y-3.5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#071936]">01. Acknowledge Arrival</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Search arriving TM registration number, verify trip details, and confirm arrival.
                </p>
              </div>
              <span className="font-mono text-xs font-semibold text-[#0b74b0] tabular-nums shrink-0">
                {inboundTrips.length} inbound
              </span>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTm}
                onChange={(e) => {
                  setSearchTm(e.target.value.toUpperCase());
                  setSelectedInboundId(null);
                }}
                placeholder="Search TM plate (e.g. 4021)..."
                className="w-full min-h-[50px] pl-10 pr-4 py-2.5 font-mono text-base font-bold bg-[#f7f9fc] border border-[#c6d4e8] rounded-md text-[#071936] placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#0b74b0] uppercase"
              />
            </div>
          </div>

          <div className="divide-y divide-[#eaf0f8] max-h-[340px] overflow-y-auto">
            {inboundTrips.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                {searchTm.trim()
                  ? `No active IN TRANSIT trip matching "${searchTm}".`
                  : 'No transit mixers are currently in transit.'}
              </div>
            ) : (
              inboundTrips.map((trip) => {
                const dispatchMs = Date.parse(trip.dispatchedAt);
                const elapsedMs = Math.max(0, nowMs - dispatchMs);
                const isOverdue = elapsedMs >= overdueMs;
                const isSelected = selectedInboundTrip?.id === trip.id;

                return (
                  <div
                    key={trip.id}
                    className={`flex items-stretch transition-colors duration-150 ${
                      isSelected
                        ? 'bg-[#071936] text-white'
                        : isOverdue
                          ? 'bg-rose-50/75 hover:bg-rose-50'
                          : 'hover:bg-[#f7faff]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedInboundId(trip.id)}
                      className="flex-1 min-w-0 text-left pl-5 pr-2 py-3.5 flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`font-mono text-sm font-bold ${
                              isSelected ? 'text-white' : 'text-[#071936]'
                            }`}
                          >
                            {trip.tmNumber}
                          </span>
                          <span className={isSelected ? 'text-blue-300/60' : 'text-slate-300'}>·</span>
                          <span
                            className={`font-mono text-xs font-semibold tabular-nums ${
                              isSelected ? 'text-sky-300' : 'text-slate-700'
                            }`}
                          >
                            {trip.quantityM3.toFixed(1)} m³
                          </span>
                        </div>
                        <div
                          className={`text-xs mt-0.5 truncate ${
                            isSelected ? 'text-blue-200/75' : 'text-slate-500'
                          }`}
                        >
                          <span className="font-mono">{trip.tripCode}</span> · {trip.plantId}{' '}
                          {trip.plantName}
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div
                          className={`font-mono text-xs font-bold tabular-nums ${
                            isOverdue
                              ? isSelected
                                ? 'text-rose-300'
                                : 'text-[#bd3861]'
                              : isSelected
                                ? 'text-white'
                                : 'text-[#071936]'
                          }`}
                        >
                          {formatDuration(elapsedMs)}
                        </div>
                        <div
                          className={`text-[11px] ${
                            isOverdue
                              ? isSelected
                                ? 'text-rose-300 font-semibold'
                                : 'text-[#bd3861] font-semibold'
                              : isSelected
                                ? 'text-blue-200/75'
                                : 'text-slate-500'
                          }`}
                        >
                          {isOverdue ? 'OVERDUE' : 'In transit'}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center pr-3 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleDeleteTrip(trip)}
                        disabled={busyAction === `delete-${trip.id}`}
                        title={`Delete ${trip.tmNumber} (${trip.tripCode})`}
                        aria-label={`Delete entry ${trip.tmNumber} (${trip.tripCode})`}
                        className={`min-h-[34px] min-w-[34px] flex items-center justify-center rounded-md transition-colors disabled:opacity-45 cursor-pointer ${
                          isSelected
                            ? 'text-blue-200/75 hover:text-rose-300 hover:bg-white/10'
                            : 'text-slate-400 hover:text-[#bd3861] hover:bg-rose-50'
                        }`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <AnimatePresence mode="wait">
            {selectedInboundTrip && (
              <motion.div
                key={selectedInboundTrip.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                className="p-5 border-t border-[#dce4f0] bg-[#f7f9fc] space-y-4"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#0b74b0]">
                    Trip Verification Manifest
                  </span>
                  <span className="font-mono text-xs font-bold text-[#071936]">
                    {selectedInboundTrip.tripCode}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3.5 text-sm">
                  <div>
                    <div className="text-[11px] text-slate-500">TM Plate</div>
                    <div className="font-mono font-bold text-[#071936]">
                      {selectedInboundTrip.tmNumber}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Load Volume</div>
                    <div className="font-mono font-bold text-[#071936] tabular-nums">
                      {selectedInboundTrip.quantityM3.toFixed(1)} m³
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Origin RMX Plant</div>
                    <div className="font-semibold text-[#071936]">
                      {selectedInboundTrip.plantId} · {selectedInboundTrip.plantName}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Dispatched At</div>
                    <div className="font-mono font-semibold text-[#071936] tabular-nums">
                      {formatShortTime(new Date(selectedInboundTrip.dispatchedAt))}
                    </div>
                  </div>
                </div>

                <motion.button
                  type="button"
                  whileTap={{ scale: 0.985 }}
                  disabled={busyAction === `arrive-${selectedInboundTrip.id}`}
                  onClick={() => handleAcknowledgeArrival(selectedInboundTrip)}
                  className="w-full min-h-[54px] px-5 py-3 bg-[#071936] hover:bg-[#0e2750] text-white text-sm font-display font-bold tracking-[0.02em] rounded-md disabled:opacity-60 transition-all cursor-pointer shadow-xs"
                >
                  {busyAction === `arrive-${selectedInboundTrip.id}`
                    ? 'RECORDING ARRIVAL...'
                    : `ACKNOWLEDGE ARRIVAL AT ${activePoint.id}`}
                </motion.button>
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        {/* Lane 2: Unloading Bay & Completion Release */}
        <section className="lg:col-span-6 bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
          <div className="p-5 border-b border-[#dce4f0] flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#071936]">02. Unloading Completion</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Select an arrived mixer at {activePoint.id} once concrete discharge finishes.
              </p>
            </div>
            <span className="font-mono text-xs font-bold text-[#75479c] tabular-nums shrink-0">
              {arrivedAtPoint.length} at bay
            </span>
          </div>

          {arrivedAtPoint.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <Truck className="w-7 h-7 text-slate-300 mx-auto" />
              <div className="text-sm font-semibold text-[#071936]">
                Unloading bay {activePoint.id} is open
              </div>
              <p className="text-xs text-slate-500 max-w-xs mx-auto">
                Acknowledge an arriving transit mixer in step 01 to move it into this bay.
              </p>
            </div>
          ) : (
            <>
              <div className="divide-y divide-[#eaf0f8]">
                {arrivedAtPoint.map((trip) => {
                  const arrivedMs = trip.arrivedAt ? Date.parse(trip.arrivedAt) : nowMs;
                  const onSiteMs = Math.max(0, nowMs - arrivedMs);
                  const isSelected = selectedArrivedTrip?.id === trip.id;

                  return (
                    <div
                      key={trip.id}
                      className={`flex items-stretch transition-colors duration-150 ${
                        isSelected ? 'bg-[#75479c]/10' : 'hover:bg-[#f7faff]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedArrivedId(trip.id)}
                        className="flex-1 min-w-0 text-left pl-5 pr-2 py-4 flex items-center justify-between gap-3 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-sm font-bold text-[#071936]">
                              {trip.tmNumber}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="font-mono text-xs font-bold text-[#071936] tabular-nums">
                              {trip.quantityM3.toFixed(1)} m³
                            </span>
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            <span className="font-mono">{trip.tripCode}</span> · {trip.plantId} ·
                            Arrived{' '}
                            <span className="font-mono tabular-nums">
                              {formatShortTime(trip.arrivedAt ? new Date(trip.arrivedAt) : null)}
                            </span>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="font-mono text-sm font-bold text-[#75479c] tabular-nums">
                            {formatDuration(onSiteMs)}
                          </div>
                          <div className="text-[11px] text-slate-500">Bay stopwatch</div>
                        </div>
                      </button>

                      <div className="flex items-center pr-3 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleDeleteTrip(trip)}
                          disabled={busyAction === `delete-${trip.id}`}
                          title={`Delete ${trip.tmNumber} (${trip.tripCode})`}
                          aria-label={`Delete entry ${trip.tmNumber} (${trip.tripCode})`}
                          className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-md text-slate-400 hover:text-[#bd3861] hover:bg-rose-50 transition-colors disabled:opacity-45 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {selectedArrivedTrip && (
                <div className="p-5 border-t border-[#dce4f0] bg-[#f7f9fc] space-y-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#75479c]">Selected Arrived Mixer</span>
                    <span className="font-mono font-bold text-[#071936]">
                      {selectedArrivedTrip.tmNumber} · {selectedArrivedTrip.quantityM3.toFixed(1)} m³
                    </span>
                  </div>

                  <p className="text-xs text-slate-600 leading-relaxed">
                    Completing unloading logs the completion timestamp, closes Trip{' '}
                    <span className="font-mono font-semibold text-[#071936]">
                      {selectedArrivedTrip.tripCode}
                    </span>
                    , and immediately releases{' '}
                    <strong className="font-mono text-[#071936]">
                      {selectedArrivedTrip.tmNumber}
                    </strong>{' '}
                    so any of the 10 RMX plants can dispatch it again.
                  </p>

                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.985 }}
                    disabled={busyAction === `complete-${selectedArrivedTrip.id}`}
                    onClick={() => handleCompleteUnloading(selectedArrivedTrip)}
                    className="w-full min-h-[54px] px-5 py-3 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-display font-bold tracking-[0.02em] rounded-md disabled:opacity-60 transition-all cursor-pointer shadow-xs"
                  >
                    {busyAction === `complete-${selectedArrivedTrip.id}`
                      ? 'CLOSING TRIP...'
                      : 'UNLOADING COMPLETED'}
                  </motion.button>
                </div>
              )}
            </>
          )}

          {completedAtPoint.length > 0 && (
            <div className="border-t border-[#dce4f0] px-5 py-4 space-y-2.5 bg-white">
              <div className="text-xs font-bold text-slate-500">
                Completed at {activePoint.id} ({completedAtPoint.length})
              </div>
              <div className="space-y-2">
                {completedAtPoint.slice(0, 4).map((trip) => (
                  <div
                    key={trip.id}
                    className="flex items-center justify-between gap-2 text-xs text-slate-600"
                  >
                    <div className="min-w-0 truncate">
                      <span className="font-mono font-bold text-[#071936]">{trip.tmNumber}</span> ·{' '}
                      <span className="font-mono">{trip.plantId}</span> ·{' '}
                      <span className="font-mono tabular-nums">{trip.quantityM3.toFixed(1)} m³</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono font-medium text-emerald-700 tabular-nums">
                        Closed {formatShortTime(trip.completedAt ? new Date(trip.completedAt) : null)}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleDeleteTrip(trip)}
                        disabled={busyAction === `delete-${trip.id}`}
                        title={`Delete ${trip.tmNumber} (${trip.tripCode})`}
                        aria-label={`Delete entry ${trip.tmNumber} (${trip.tripCode})`}
                        className="min-h-[30px] min-w-[30px] flex items-center justify-center rounded-md text-slate-400 hover:text-[#bd3861] hover:bg-rose-50 transition-colors disabled:opacity-45 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
