import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, CheckCircle2, MapPin, Search, Truck } from 'lucide-react';
import {
  formatShortTime,
  getPointById,
  getPumpById,
  getPumpsByZone,
  RMX_PLANTS,
  UNLOADING_POINTS,
  UNLOADING_PUMPS,
  UNLOADING_ZONES,
} from '../constants/stations';
import { acknowledgeArrival, completeUnloading, updateTripPump } from '../lib/api';
import type { ProjectConfig, TripRecord } from '../types/domain';
import { LiveElapsedTimer } from './LiveTimers';

interface ReceiverViewProps {
  mode: 'ack' | 'unload';
  selectedPointId: string;
  stationLockedByUrl: boolean;
  onSelectPoint: (pointId: string) => void;
  operatorName: string;
  onChangeOperatorName: (name: string) => void;
  trips: TripRecord[];
  config: ProjectConfig;
  onSwitchTab?: (tab: 'ack' | 'unload') => void;
}

export function ReceiverView({
  mode,
  selectedPointId,
  stationLockedByUrl,
  onSelectPoint,
  operatorName,
  onChangeOperatorName,
  trips,
  config,
  onSwitchTab,
}: ReceiverViewProps) {
  const [searchTm, setSearchTm] = useState('');
  const [selectedInboundId, setSelectedInboundId] = useState<string | null>(null);
  const [selectedInboundPumpId, setSelectedInboundPumpId] = useState<string>('');
  const [selectedArrivedId, setSelectedArrivedId] = useState<string | null>(null);
  const [arrivedZoneFilter, setArrivedZoneFilter] = useState<'ALL' | 'SOUTH' | 'EAST' | 'NORTH'>('ALL');
  const [completionPumpChoice, setCompletionPumpChoice] = useState<Record<string, string>>({});
  const [slaTickMs, setSlaTickMs] = useState(() => Date.now());

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
    linkTab?: 'ack' | 'unload';
    linkLabel?: string;
  } | null>(null);

  useEffect(() => {
    setFeedback(null);
    setSearchTm('');
  }, [mode]);

  useEffect(() => {
    if (trips.length === 0) {
      setSelectedInboundId(null);
      setSelectedInboundPumpId('');
      setSelectedArrivedId(null);
      setArrivedZoneFilter('ALL');
      setCompletionPumpChoice({});
      setSearchTm('');
    }
  }, [trips.length]);

  useEffect(() => {
    const timer = window.setInterval(() => setSlaTickMs(Date.now()), 10_000);
    return () => window.clearInterval(timer);
  }, []);

  const activePoint = getPointById(selectedPointId) || UNLOADING_POINTS[0];
  const overdueMs = config.overdueMinutes * 60_000;
  const maxPumpNum = UNLOADING_PUMPS.length;

  const { inboundTrips, arrivedAtPoint, completedAtPoint } = useMemo(() => {
    const q = searchTm.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    const inbound: TripRecord[] = [];
    const arrived: TripRecord[] = [];
    const completed: TripRecord[] = [];

    for (const t of trips) {
      if (t.status === 'IN_TRANSIT') {
        if (mode === 'ack' && q) {
          const tmClean = t.tmId.toLowerCase();
          const codeClean = t.tripCode.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (!tmClean.includes(q) && !codeClean.includes(q)) continue;
        }
        inbound.push(t);
      } else if (t.status === 'ARRIVED') {
        if (mode === 'unload' && q) {
          const tmClean = t.tmId.toLowerCase();
          const codeClean = t.tripCode.toLowerCase().replace(/[^a-z0-9]/g, '');
          const pumpClean = (t.pumpName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
          if (!tmClean.includes(q) && !codeClean.includes(q) && !pumpClean.includes(q)) continue;
        }
        arrived.push(t);
      } else if (t.status === 'COMPLETED') {
        completed.push(t);
      }
    }

    inbound.sort((a, b) => a.dispatchedAt.localeCompare(b.dispatchedAt));
    arrived.sort((a, b) => (a.arrivedAt || '').localeCompare(b.arrivedAt || ''));
    completed.sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || ''));

    return {
      inboundTrips: inbound,
      arrivedAtPoint: arrived,
      completedAtPoint: completed,
    };
  }, [trips, searchTm, mode]);

  const activeUnloadingByPump = useMemo(() => {
    const map = new Map<string, TripRecord[]>();
    for (const t of trips) {
      if (t.status !== 'ARRIVED' || !t.pumpId) continue;
      const list = map.get(t.pumpId) || [];
      list.push(t);
      map.set(t.pumpId, list);
    }
    return map;
  }, [trips]);

  const allArrivedCount = useMemo(
    () => trips.filter((t) => t.status === 'ARRIVED').length,
    [trips],
  );

  const pendingUnloadByZone = useMemo(() => {
    return UNLOADING_ZONES.map((z) => {
      const list = trips.filter((t) => t.status === 'ARRIVED' && t.zone === z.id);
      return {
        ...z,
        count: list.length,
        volumeM3: list.reduce((sum, t) => sum + t.quantityM3, 0),
      };
    });
  }, [trips]);

  const filteredArrivedAtPoint = useMemo(() => {
    if (arrivedZoneFilter === 'ALL') return arrivedAtPoint;
    return arrivedAtPoint.filter((t) => t.zone === arrivedZoneFilter);
  }, [arrivedAtPoint, arrivedZoneFilter]);

  const selectedInboundTrip = useMemo(() => {
    if (!selectedInboundId) {
      return inboundTrips.length === 1 && searchTm.trim() ? inboundTrips[0] : inboundTrips[0] ?? null;
    }
    return inboundTrips.find((t) => t.id === selectedInboundId) ?? inboundTrips[0] ?? null;
  }, [inboundTrips, selectedInboundId, searchTm]);

  const selectedArrivedTrip = useMemo(() => {
    if (!selectedArrivedId) return filteredArrivedAtPoint[0] ?? null;
    return (
      filteredArrivedAtPoint.find((t) => t.id === selectedArrivedId) ??
      filteredArrivedAtPoint[0] ??
      null
    );
  }, [filteredArrivedAtPoint, selectedArrivedId]);

  const pointDeliveredM3 = useMemo(() => {
    return completedAtPoint.reduce((sum, t) => sum + t.quantityM3, 0);
  }, [completedAtPoint]);

  const selectedInboundPump = selectedInboundPumpId ? getPumpById(selectedInboundPumpId) : undefined;
  const activeCompletionPumpId = selectedArrivedTrip
    ? completionPumpChoice[selectedArrivedTrip.id] ?? selectedArrivedTrip.pumpId ?? ''
    : '';
  const activeCompletionPump = activeCompletionPumpId
    ? getPumpById(activeCompletionPumpId)
    : undefined;

  const handleAcknowledgeArrival = async (trip: TripRecord) => {
    if (!selectedInboundPump) {
      setFeedback({
        type: 'error',
        text: `Select a pump (PUMP 1–${maxPumpNum}) before confirming arrival.`,
      });
      return;
    }
    setBusyAction(`arrive-${trip.id}`);
    setFeedback(null);
    try {
      await acknowledgeArrival({
        tripId: trip.id,
        pointId: activePoint.id,
        pumpId: selectedInboundPump.id,
        receiverName: operatorName || `${selectedInboundPump.name} Receiver`,
      });
      setSearchTm('');
      setSelectedInboundId(null);
      setSelectedInboundPumpId('');
      setSelectedArrivedId(trip.id);
      setFeedback({
        type: 'success',
        text: `Arrival confirmed for ${trip.tmNumber} (${trip.tripCode}) at ${selectedInboundPump.name} · ${selectedInboundPump.zone} Zone.`,
        linkTab: 'unload',
        linkLabel: 'Open Unloading Tab →',
      });
    } catch (err) {
      const e = err as Error;
      setFeedback({
        type: 'error',
        text: e.message || 'Failed to acknowledge arrival.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSwitchPumpLive = async (trip: TripRecord, nextPumpId: string) => {
    setCompletionPumpChoice((prev) => ({ ...prev, [trip.id]: nextPumpId }));
    if (trip.pumpId === nextPumpId) return;
    const pump = getPumpById(nextPumpId);
    if (!pump) return;
    setBusyAction(`pump-${trip.id}`);
    setFeedback(null);
    try {
      await updateTripPump(trip.id, pump.id);
      setFeedback({
        type: 'success',
        text: `Updated ${trip.tmNumber} to ${pump.name} (${pump.zone} Zone) across live Control Tower.`,
      });
    } catch (err) {
      const e = err as Error;
      setFeedback({
        type: 'error',
        text: e.message || 'Failed to update unloading pump.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCompleteUnloading = async (trip: TripRecord) => {
    const chosenPumpId = completionPumpChoice[trip.id] ?? trip.pumpId ?? '';
    const pump = chosenPumpId ? getPumpById(chosenPumpId) : undefined;
    if (!pump) {
      setFeedback({
        type: 'error',
        text: `Please select which pump (PUMP 1–${maxPumpNum}) unloaded this mixer before completing.`,
      });
      return;
    }

    setBusyAction(`complete-${trip.id}`);
    setFeedback(null);
    try {
      await completeUnloading(trip.id, pump.id !== trip.pumpId ? pump.id : undefined);
      setSelectedArrivedId(null);
      setCompletionPumpChoice((prev) => {
        const next = { ...prev };
        delete next[trip.id];
        return next;
      });
      setFeedback({
        type: 'success',
        text: `Unloading completed for ${trip.tmNumber} (${trip.quantityM3.toFixed(1)} m³ unloaded at ${pump.name} · ${pump.zone} Zone). Mixer released for dispatch.`,
      });
    } catch (err) {
      const e = err as Error;
      setFeedback({
        type: 'error',
        text: e.message || 'Failed to complete unloading.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const isAck = mode === 'ack';

  return (
    <div className="space-y-6">
      {/* Adani Cement Dedicated Station Banner */}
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
              {isAck ? (
                <MapPin className="w-3.5 h-3.5 text-sky-300" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />
              )}
              <span>
                {stationLockedByUrl
                  ? 'Unloading Point Auto-Identified via Station Link'
                  : isAck
                    ? 'Gate & Arrival Desk · Step 1 of 2'
                    : 'Pour Deck & Pump Release · Step 2 of 2'}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-[-0.02em]">
              {isAck ? 'Acknowledge Arrival' : 'Unloading Completion'}
            </h1>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-blue-200/85">
              <span>
                {activePoint.id} · {activePoint.name} ({maxPumpNum} Pumps)
              </span>
              <span aria-hidden="true">·</span>
              {isAck ? (
                <span className="font-mono text-sky-300 font-semibold tabular-nums">
                  {inboundTrips.length} {inboundTrips.length === 1 ? 'TM' : 'TMs'} in transit
                </span>
              ) : (
                <span className="font-mono text-purple-200 font-semibold tabular-nums">
                  {allArrivedCount} waiting at site
                </span>
              )}
              <span aria-hidden="true">·</span>
              <span className="font-mono text-white font-semibold tabular-nums">
                {pointDeliveredM3.toFixed(1)} / {config.targetVolumeM3.toLocaleString()} m³ unloaded
              </span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2 shrink-0">
            {!stationLockedByUrl && UNLOADING_POINTS.length > 1 && (
              <div>
                <label
                  htmlFor="point-switch"
                  className="block text-[11px] font-medium text-blue-200/80 mb-1"
                >
                  Unloading point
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
                {isAck ? 'Gate Operator Name' : 'Pour Supervisor Name'}
              </label>
              <input
                id="receiver-name"
                type="text"
                maxLength={40}
                value={operatorName}
                onChange={(e) => onChangeOperatorName(e.target.value)}
                placeholder="Optional"
                className="w-full sm:w-44 min-h-[40px] px-3 py-1.5 text-xs font-medium bg-[#0b2349]/90 border border-white/20 rounded-md text-white placeholder:text-blue-200/50 focus:outline-none focus:border-sky-300"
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
            className={`px-5 py-3.5 rounded-lg border text-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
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
            <div className="flex items-center gap-3 shrink-0">
              {feedback.linkTab && onSwitchTab && (
                <button
                  type="button"
                  onClick={() => onSwitchTab(feedback.linkTab!)}
                  className="text-xs font-bold text-[#071936] hover:text-[#0b74b0] underline cursor-pointer whitespace-nowrap"
                >
                  {feedback.linkLabel}
                </button>
              )}
              <button
                type="button"
                onClick={() => setFeedback(null)}
                className="text-xs font-semibold underline shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {isAck ? (
        /* Dedicated ACK ARRIVAL Workspace */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Searchable Inbound Transit Mixer Queue */}
          <section className="lg:col-span-6 bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
            <div className="p-5 border-b border-[#dce4f0] space-y-3.5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-[#071936]">Inbound Transit Mixers</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Select an arriving TM below to verify its dispatch details and assign a pump.
                  </p>
                </div>
                <span className="font-mono text-xs font-semibold text-[#0b74b0] tabular-nums shrink-0">
                  {inboundTrips.length} in transit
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
                  placeholder="Search TM plate (e.g. AP39WF7188 or 7188)..."
                  className="w-full min-h-[50px] pl-10 pr-4 py-2.5 font-mono text-base font-bold bg-[#f7f9fc] border border-[#c6d4e8] rounded-md text-[#071936] placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#0b74b0] uppercase"
                />
              </div>
            </div>

            <div className="divide-y divide-[#eaf0f8] max-h-[540px] overflow-y-auto">
              {inboundTrips.length === 0 ? (
                <div className="p-12 text-center space-y-2">
                  <Truck className="w-7 h-7 text-slate-300 mx-auto" />
                  <div className="text-sm font-semibold text-[#071936]">
                    {searchTm.trim()
                      ? `No IN TRANSIT mixer matching "${searchTm}"`
                      : 'No transit mixers currently in transit'}
                  </div>
                  <p className="text-xs text-slate-500 max-w-xs mx-auto">
                    Mixers dispatched from RMX plants appear here immediately for arrival check-in.
                  </p>
                </div>
              ) : (
                inboundTrips.map((trip) => {
                  const dispatchMs = Date.parse(trip.dispatchedAt);
                  const elapsedMs = Math.max(0, slaTickMs - dispatchMs);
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
                        className="flex-1 min-w-0 text-left px-5 py-4 flex items-center justify-between gap-3 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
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
                            {trip.batchNumber && (
                              <>
                                <span className={isSelected ? 'text-blue-300/60' : 'text-slate-300'}>·</span>
                                <span
                                  className={`font-mono text-[11px] font-semibold ${
                                    isSelected ? 'text-blue-100' : 'text-[#071936]'
                                  }`}
                                >
                                  Batch {trip.batchNumber}
                                </span>
                              </>
                            )}
                            {trip.temperatureC !== null && (
                              <>
                                <span className={isSelected ? 'text-blue-300/60' : 'text-slate-300'}>·</span>
                                <span
                                  className={`font-mono text-[11px] font-semibold tabular-nums ${
                                    isSelected ? 'text-amber-300' : 'text-amber-800'
                                  }`}
                                >
                                  {trip.temperatureC.toFixed(1)}°C
                                </span>
                              </>
                            )}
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
                            <LiveElapsedTimer sinceMs={dispatchMs} />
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
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* Right: Trip Verification Manifest & Pump Assignment */}
          <section className="lg:col-span-6 bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
            <div className="p-5 border-b border-[#dce4f0] flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#071936]">
                  Assign Pump &amp; Confirm Arrival
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Confirming moves the mixer into the Unloading tab with a live pump stopwatch.
                </p>
              </div>
              {selectedInboundTrip && (
                <span className="font-mono text-xs font-bold text-[#0b74b0] shrink-0">
                  {selectedInboundTrip.tripCode}
                </span>
              )}
            </div>

            {!selectedInboundTrip ? (
              <div className="p-14 text-center space-y-2">
                <MapPin className="w-7 h-7 text-slate-300 mx-auto" />
                <div className="text-sm font-semibold text-[#071936]">Select an inbound mixer</div>
                <p className="text-xs text-slate-500 max-w-xs mx-auto">
                  Choose a vehicle from the Inbound Transit Mixers list to verify its batch details
                  and assign an unloading pump.
                </p>
              </div>
            ) : (
              <AnimatePresence mode="wait">
                <motion.div
                  key={selectedInboundTrip.id}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 4 }}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                  className="p-5 space-y-5"
                >
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5 text-sm bg-[#f7f9fc] border border-[#dce4f0] rounded-md p-4">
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
                      <div className="text-[11px] text-slate-500">Batch No / Temp</div>
                      <div className="font-mono font-bold text-[#071936] tabular-nums">
                        {selectedInboundTrip.batchNumber || '—'} ·{' '}
                        {selectedInboundTrip.temperatureC !== null
                          ? `${selectedInboundTrip.temperatureC.toFixed(1)}°C`
                          : '—'}
                      </div>
                    </div>
                    <div className="col-span-2">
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

                  {/* Required Zone-Grouped Pump Selector */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#071936]">
                        Select Unloading Pump *
                      </span>
                      <span
                        className={`font-mono text-xs font-bold ${
                          selectedInboundPump ? 'text-[#75479c]' : 'text-[#bd3861]'
                        }`}
                      >
                        {selectedInboundPump
                          ? `${selectedInboundPump.name} · ${selectedInboundPump.zone} ZONE`
                          : `Select PUMP 1–${maxPumpNum}`}
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      {UNLOADING_ZONES.map((zoneMeta) => {
                        const zonePumps = getPumpsByZone(zoneMeta.id);
                        return (
                          <div
                            key={zoneMeta.id}
                            className="bg-[#f7f9fc] border border-[#dce4f0] rounded-md p-3 space-y-2"
                          >
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="font-bold text-[#071936] tracking-wide">
                                {zoneMeta.id} ZONE
                              </span>
                              <span className="font-mono text-slate-500">{zoneMeta.pumpRange}</span>
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                              {zonePumps.map((pump) => {
                                const isPicked = selectedInboundPumpId === pump.id;
                                const busyList = activeUnloadingByPump.get(pump.id) || [];
                                return (
                                  <button
                                    key={pump.id}
                                    type="button"
                                    onClick={() => setSelectedInboundPumpId(pump.id)}
                                    className={`min-h-[42px] px-2.5 py-1.5 rounded-md border text-center transition-all cursor-pointer ${
                                      isPicked
                                        ? 'bg-[#75479c] border-[#75479c] text-white shadow-2xs'
                                        : busyList.length > 0
                                          ? 'bg-purple-50 border-purple-200 text-[#75479c] hover:border-[#75479c]'
                                          : 'bg-white border-[#dce4f0] text-[#071936] hover:border-[#0b74b0]'
                                    }`}
                                  >
                                    <div className="font-mono text-xs font-bold leading-tight">
                                      {pump.name}
                                    </div>
                                    {busyList.length > 0 && (
                                      <div
                                        className={`font-mono text-[10px] leading-tight mt-0.5 ${
                                          isPicked ? 'text-purple-100' : 'text-[#75479c]'
                                        }`}
                                      >
                                        {busyList.length} waiting
                                      </div>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.985 }}
                    disabled={
                      !selectedInboundPump || busyAction === `arrive-${selectedInboundTrip.id}`
                    }
                    onClick={() => handleAcknowledgeArrival(selectedInboundTrip)}
                    className="w-full min-h-[54px] px-5 py-3 bg-[#071936] hover:bg-[#0e2750] text-white text-sm font-display font-bold tracking-[0.02em] rounded-md disabled:opacity-45 transition-all cursor-pointer shadow-xs"
                  >
                    {busyAction === `arrive-${selectedInboundTrip.id}`
                      ? 'RECORDING ARRIVAL...'
                      : selectedInboundPump
                        ? `CONFIRM ARRIVAL AT ${selectedInboundPump.name} (${selectedInboundPump.zone})`
                        : 'SELECT A PUMP ABOVE TO CONFIRM ARRIVAL'}
                  </motion.button>
                </motion.div>
              </AnimatePresence>
            )}
          </section>
        </div>
      ) : (
        /* Dedicated UNLOADING COMPLETION Workspace */
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left: Zone Filters + Waiting at Site Queue */}
            <section className="lg:col-span-6 bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
              <div className="p-5 border-b border-[#dce4f0] space-y-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-[#071936]">
                      Waiting at Site (Acknowledged)
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Mixers checked in and ready to close once concrete unloading finishes.
                    </p>
                  </div>
                  <span className="font-mono text-xs font-bold text-[#75479c] tabular-nums shrink-0">
                    {allArrivedCount} waiting
                  </span>
                </div>

                {/* Zone-Wise Waiting Filter Cards */}
                <div className="grid grid-cols-3 gap-2">
                  {pendingUnloadByZone.map((z) => {
                    const active = arrivedZoneFilter === z.id;
                    return (
                      <button
                        key={z.id}
                        type="button"
                        onClick={() => setArrivedZoneFilter(active ? 'ALL' : z.id)}
                        className={`px-3 py-2.5 rounded-md border text-left transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#75479c] border-[#75479c] text-white'
                            : z.count > 0
                              ? 'bg-purple-50/75 border-purple-200 text-[#071936] hover:border-[#75479c]'
                              : 'bg-[#f7f9fc] border-[#dce4f0] text-slate-500 hover:border-[#c6d4e8]'
                        }`}
                      >
                        <div className="font-mono text-[10.5px] font-bold tracking-wide">
                          {z.id} ZONE
                        </div>
                        <div
                          className={`font-mono text-sm font-bold tabular-nums mt-0.5 ${
                            active ? 'text-white' : z.count > 0 ? 'text-[#75479c]' : 'text-slate-600'
                          }`}
                        >
                          {z.count} {z.count === 1 ? 'TM' : 'TMs'}
                        </div>
                        <div
                          className={`font-mono text-[10px] tabular-nums ${
                            active ? 'text-purple-100' : 'text-slate-500'
                          }`}
                        >
                          {z.volumeM3.toFixed(1)} m³
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchTm}
                    onChange={(e) => {
                      setSearchTm(e.target.value.toUpperCase());
                      setSelectedArrivedId(null);
                    }}
                    placeholder="Filter waiting TM plate or pump (e.g. PUMP 3)..."
                    className="w-full min-h-[44px] pl-10 pr-4 py-2 font-mono text-sm font-semibold bg-[#f7f9fc] border border-[#c6d4e8] rounded-md text-[#071936] placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#75479c]"
                  />
                </div>
              </div>

              {filteredArrivedAtPoint.length === 0 ? (
                <div className="p-12 text-center space-y-2.5">
                  <Truck className="w-7 h-7 text-slate-300 mx-auto" />
                  <div className="text-sm font-semibold text-[#071936]">
                    {arrivedZoneFilter !== 'ALL'
                      ? `No mixers waiting in ${arrivedZoneFilter} Zone`
                      : searchTm.trim()
                        ? `No waiting mixer matching "${searchTm}"`
                        : 'No mixers waiting to unload'}
                  </div>
                  <p className="text-xs text-slate-500 max-w-xs mx-auto">
                    {arrivedZoneFilter !== 'ALL'
                      ? 'Click the active zone button above to show all waiting mixers.'
                      : 'Check in an arriving mixer in the Ack Arrival tab to send it here.'}
                  </p>
                  {onSwitchTab && allArrivedCount === 0 && (
                    <button
                      type="button"
                      onClick={() => onSwitchTab('ack')}
                      className="mt-1 min-h-[38px] px-4 py-1.5 text-xs font-semibold text-white bg-[#071936] hover:bg-[#0e2750] rounded-md cursor-pointer"
                    >
                      Go to Ack Arrival
                    </button>
                  )}
                </div>
              ) : (
                <div className="divide-y divide-[#eaf0f8] max-h-[500px] overflow-y-auto">
                  {filteredArrivedAtPoint.map((trip) => {
                    const arrivedMs = trip.arrivedAt
                      ? Date.parse(trip.arrivedAt)
                      : Date.parse(trip.dispatchedAt);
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
                          className="flex-1 min-w-0 text-left px-5 py-4 flex items-center justify-between gap-3 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-sm font-bold text-[#071936]">
                                {trip.tmNumber}
                              </span>
                              <span className="text-slate-300">·</span>
                              <span className="font-mono text-xs font-bold text-[#071936] tabular-nums">
                                {trip.quantityM3.toFixed(1)} m³
                              </span>
                              {trip.pumpName && (
                                <>
                                  <span className="text-slate-300">·</span>
                                  <span className="font-mono text-xs font-bold text-[#75479c]">
                                    {trip.pumpName} ({trip.zone})
                                  </span>
                                </>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 mt-0.5">
                              <span className="font-mono">{trip.tripCode}</span> · {trip.plantId} ·
                              {trip.batchNumber ? ` Batch ${trip.batchNumber} · ` : ' '}
                              Arrived{' '}
                              <span className="font-mono tabular-nums">
                                {formatShortTime(trip.arrivedAt ? new Date(trip.arrivedAt) : null)}
                              </span>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div className="font-mono text-sm font-bold text-[#75479c] tabular-nums">
                              <LiveElapsedTimer sinceMs={arrivedMs} />
                            </div>
                            <div className="text-[11px] text-slate-500">Pump stopwatch</div>
                          </div>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Right: Complete Unloading Action Panel */}
            <section className="lg:col-span-6 bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
              <div className="p-5 border-b border-[#dce4f0] flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-[#071936]">Close Unloading &amp; Release TM</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Verify the unloading pump, then mark the mixer finished to release it for dispatch.
                  </p>
                </div>
                {selectedArrivedTrip && (
                  <span className="font-mono text-xs font-bold text-[#75479c] shrink-0">
                    {selectedArrivedTrip.tripCode}
                  </span>
                )}
              </div>

              {!selectedArrivedTrip ? (
                <div className="p-14 text-center space-y-2">
                  <CheckCircle2 className="w-7 h-7 text-slate-300 mx-auto" />
                  <div className="text-sm font-semibold text-[#071936]">No mixer selected</div>
                  <p className="text-xs text-slate-500 max-w-xs mx-auto">
                    Select a waiting mixer from the list on the left to confirm its pump and
                    complete unloading.
                  </p>
                </div>
              ) : (
                <div className="p-5 space-y-5">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5 text-sm bg-[#f7f9fc] border border-[#dce4f0] rounded-md p-4">
                    <div>
                      <div className="text-[11px] text-slate-500">TM Plate</div>
                      <div className="font-mono font-bold text-[#071936]">
                        {selectedArrivedTrip.tmNumber}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Load Volume</div>
                      <div className="font-mono font-bold text-[#071936] tabular-nums">
                        {selectedArrivedTrip.quantityM3.toFixed(1)} m³
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Wait Time</div>
                      <div className="font-mono font-bold text-[#75479c] tabular-nums">
                        <LiveElapsedTimer
                          sinceMs={
                            selectedArrivedTrip.arrivedAt
                              ? Date.parse(selectedArrivedTrip.arrivedAt)
                              : Date.parse(selectedArrivedTrip.dispatchedAt)
                          }
                        />
                      </div>
                    </div>
                    <div className="col-span-2">
                      <div className="text-[11px] text-slate-500">Origin RMX Plant</div>
                      <div className="font-semibold text-[#071936]">
                        {selectedArrivedTrip.plantId} · {selectedArrivedTrip.plantName}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Arrived At</div>
                      <div className="font-mono font-semibold text-[#071936] tabular-nums">
                        {formatShortTime(
                          selectedArrivedTrip.arrivedAt
                            ? new Date(selectedArrivedTrip.arrivedAt)
                            : null,
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Confirm or Switch Pump */}
                  <div className="bg-[#f7f9fc] border border-[#dce4f0] rounded-md p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <label
                        htmlFor="completion-pump-select"
                        className="font-bold text-[#071936]"
                      >
                        Unloading Pump &amp; Zone
                      </label>
                      <span className="font-mono font-bold text-[#75479c]">
                        {activeCompletionPump
                          ? `${activeCompletionPump.name} · ${activeCompletionPump.zone} ZONE`
                          : 'Select pump'}
                      </span>
                    </div>
                    <select
                      id="completion-pump-select"
                      value={activeCompletionPumpId}
                      disabled={busyAction === `pump-${selectedArrivedTrip.id}`}
                      onChange={(e) =>
                        void handleSwitchPumpLive(selectedArrivedTrip, e.target.value)
                      }
                      className="w-full min-h-[44px] px-3 py-2 font-mono text-xs font-semibold bg-white border border-[#c6d4e8] rounded-md text-[#071936] focus:outline-none focus:border-[#75479c]"
                    >
                      <option value="">
                        Select Pump (PUMP 1 – PUMP {maxPumpNum})...
                      </option>
                      {UNLOADING_ZONES.map((zoneMeta) => (
                        <optgroup
                          key={zoneMeta.id}
                          label={`${zoneMeta.id} ZONE (${zoneMeta.pumpRange})`}
                        >
                          {getPumpsByZone(zoneMeta.id).map((pump) => (
                            <option key={pump.id} value={pump.id}>
                              {pump.name} · {pump.zone} Zone
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </div>

                  <p className="text-xs text-slate-600 leading-relaxed">
                    Completing unloading logs the completion timestamp
                    {activeCompletionPump
                      ? ` at ${activeCompletionPump.name} (${activeCompletionPump.zone} Zone)`
                      : ''}
                    , closes Trip{' '}
                    <span className="font-mono font-semibold text-[#071936]">
                      {selectedArrivedTrip.tripCode}
                    </span>
                    , and immediately releases{' '}
                    <strong className="font-mono text-[#071936]">
                      {selectedArrivedTrip.tmNumber}
                    </strong>{' '}
                    so any of the {RMX_PLANTS.length} RMX plants can dispatch it again.
                  </p>

                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.985 }}
                    disabled={
                      !activeCompletionPump ||
                      busyAction === `complete-${selectedArrivedTrip.id}` ||
                      busyAction === `pump-${selectedArrivedTrip.id}`
                    }
                    onClick={() => handleCompleteUnloading(selectedArrivedTrip)}
                    className="w-full min-h-[54px] px-5 py-3 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-display font-bold tracking-[0.02em] rounded-md disabled:opacity-50 transition-all cursor-pointer shadow-xs"
                  >
                    {busyAction === `complete-${selectedArrivedTrip.id}`
                      ? 'CLOSING TRIP...'
                      : activeCompletionPump
                        ? `UNLOADING COMPLETED (${activeCompletionPump.name} · ${activeCompletionPump.zone})`
                        : 'SELECT PUMP ABOVE TO COMPLETE'}
                  </motion.button>
                </div>
              )}
            </section>
          </div>

          {/* Recently Completed Pours */}
          {completedAtPoint.length > 0 && (
            <section className="bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
              <div className="px-5 py-3.5 border-b border-[#dce4f0] flex items-center justify-between gap-3">
                <h3 className="text-sm font-bold text-[#071936]">
                  Recently Completed Unloads ({completedAtPoint.length})
                </h3>
                <span className="font-mono text-xs font-bold text-emerald-700 tabular-nums">
                  {pointDeliveredM3.toFixed(1)} m³ total unloaded
                </span>
              </div>
              <div className="divide-y divide-[#eaf0f8]">
                {completedAtPoint.slice(0, 8).map((trip) => (
                  <div
                    key={trip.id}
                    className="px-5 py-3 flex items-center justify-between gap-3 text-xs text-slate-600"
                  >
                    <div className="min-w-0 truncate">
                      <span className="font-mono font-bold text-[#071936]">{trip.tmNumber}</span> ·{' '}
                      <span className="font-mono">{trip.plantId}</span> ·{' '}
                      <span className="font-mono font-semibold text-[#071936] tabular-nums">
                        {trip.quantityM3.toFixed(1)} m³
                      </span>
                      {trip.pumpName && (
                        <>
                          {' · '}
                          <span className="font-mono font-semibold text-[#75479c]">
                            {trip.pumpName} ({trip.zone})
                          </span>
                        </>
                      )}
                    </div>
                    <span className="font-mono font-medium text-emerald-700 tabular-nums shrink-0">
                      Closed {formatShortTime(trip.completedAt ? new Date(trip.completedAt) : null)}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
