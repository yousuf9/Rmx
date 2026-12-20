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
  selectedPointId: string;
  stationLockedByUrl: boolean;
  onSelectPoint: (pointId: string) => void;
  operatorName: string;
  onChangeOperatorName: (name: string) => void;
  trips: TripRecord[];
  config: ProjectConfig;
}

export function ReceiverView({
  selectedPointId,
  stationLockedByUrl,
  onSelectPoint,
  operatorName,
  onChangeOperatorName,
  trips,
  config,
}: ReceiverViewProps) {
  const [searchTm, setSearchTm] = useState('');
  const [selectedInboundId, setSelectedInboundId] = useState<string | null>(null);
  const [selectedInboundPumpId, setSelectedInboundPumpId] = useState<string>('');
  const [selectedArrivedId, setSelectedArrivedId] = useState<string | null>(null);
  const [arrivedZoneFilter, setArrivedZoneFilter] = useState<'ALL' | 'SOUTH' | 'EAST' | 'NORTH'>('ALL');
  const [completionPumpChoice, setCompletionPumpChoice] = useState<Record<string, string>>({});
  const [slaTickMs, setSlaTickMs] = useState(() => Date.now());

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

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

  const { inboundTrips, arrivedAtPoint, completedAtPoint } = useMemo(() => {
    const q = searchTm.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    const inbound: TripRecord[] = [];
    const arrived: TripRecord[] = [];
    const completed: TripRecord[] = [];

    for (const t of trips) {
      if (t.status === 'IN_TRANSIT') {
        if (q) {
          const tmClean = t.tmId.toLowerCase();
          const codeClean = t.tripCode.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (!tmClean.includes(q) && !codeClean.includes(q)) continue;
        }
        inbound.push(t);
      } else if (t.status === 'ARRIVED') {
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
  }, [trips, searchTm]);

  const activeUnloadingByPump = useMemo(() => {
    const map = new Map<string, TripRecord[]>();
    for (const t of arrivedAtPoint) {
      if (!t.pumpId) continue;
      const list = map.get(t.pumpId) || [];
      list.push(t);
      map.set(t.pumpId, list);
    }
    return map;
  }, [arrivedAtPoint]);

  const pendingUnloadByZone = useMemo(() => {
    return UNLOADING_ZONES.map((z) => {
      const list = arrivedAtPoint.filter((t) => t.zone === z.id);
      return {
        ...z,
        count: list.length,
        volumeM3: list.reduce((sum, t) => sum + t.quantityM3, 0),
      };
    });
  }, [arrivedAtPoint]);

  const filteredArrivedAtPoint = useMemo(() => {
    if (arrivedZoneFilter === 'ALL') return arrivedAtPoint;
    return arrivedAtPoint.filter((t) => t.zone === arrivedZoneFilter);
  }, [arrivedAtPoint, arrivedZoneFilter]);

  const selectedInboundTrip = useMemo(() => {
    if (!selectedInboundId) {
      return inboundTrips.length === 1 && searchTm.trim() ? inboundTrips[0] : null;
    }
    return inboundTrips.find((t) => t.id === selectedInboundId) ?? null;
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
        text: 'Select a pump (PUMP 1–15) before confirming unloading arrival.',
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
        text: 'Please select which pump (PUMP 1–15) unloaded this mixer before completing.',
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
        text: `Unloading completed for ${trip.tmNumber} (${trip.quantityM3.toFixed(1)} m³ placed at ${pump.name} · ${pump.zone} Zone). Mixer released for dispatch.`,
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
                  : 'Adani Site Receipt & Unloading Point'}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-[-0.02em]">
              <span className="font-mono text-sky-300">{activePoint.id}</span> · {activePoint.name}
            </h1>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-blue-200/85">
              <span>{UNLOADING_PUMPS.length} Pumps (SOUTH · EAST · NORTH)</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-white font-semibold tabular-nums">
                {pointDeliveredM3.toFixed(1)} / {config.targetVolumeM3.toLocaleString()} m³ placed
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-purple-200 font-semibold tabular-nums">
                {arrivedAtPoint.length} unloading now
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
        {/* Lane 1: Inbound Arrival Verification & Pump Selection */}
        <section className="lg:col-span-6 bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
          <div className="p-5 border-b border-[#dce4f0] space-y-3.5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#071936]">01. Acknowledge Arrival &amp; Select Pump</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Search arriving TM registration number, choose its unloading pump (PUMP 1–15), and confirm arrival.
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
                placeholder="Search TM plate (e.g. AP39WF7188 or 7188)..."
                className="w-full min-h-[50px] pl-10 pr-4 py-2.5 font-mono text-base font-bold bg-[#f7f9fc] border border-[#c6d4e8] rounded-md text-[#071936] placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#0b74b0] uppercase"
              />
            </div>
          </div>

          <div className="divide-y divide-[#eaf0f8] max-h-[300px] overflow-y-auto">
            {inboundTrips.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                {searchTm.trim()
                  ? `No active IN TRANSIT trip matching "${searchTm}".`
                  : 'No transit mixers are currently in transit.'}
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
                      className="flex-1 min-w-0 text-left px-5 py-3.5 flex items-center justify-between gap-3 cursor-pointer"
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

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5 text-sm">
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
                  <div className="col-span-2 sm:col-span-2">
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
                <div className="space-y-2.5 pt-2 border-t border-[#dce4f0]">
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
                        : 'Select PUMP 1–15'}
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {UNLOADING_ZONES.map((zoneMeta) => {
                      const zonePumps = getPumpsByZone(zoneMeta.id);
                      return (
                        <div
                          key={zoneMeta.id}
                          className="bg-white border border-[#dce4f0] rounded-md p-2.5 space-y-2"
                        >
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-bold text-[#071936] tracking-wide">
                              {zoneMeta.id} ZONE
                            </span>
                            <span className="font-mono text-slate-500">{zoneMeta.pumpRange}</span>
                          </div>
                          <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                            {zonePumps.map((pump) => {
                              const isPicked = selectedInboundPumpId === pump.id;
                              const busyList = activeUnloadingByPump.get(pump.id) || [];
                              return (
                                <button
                                  key={pump.id}
                                  type="button"
                                  onClick={() => setSelectedInboundPumpId(pump.id)}
                                  className={`min-h-[38px] px-2 py-1.5 rounded-md border text-center transition-all cursor-pointer ${
                                    isPicked
                                      ? 'bg-[#75479c] border-[#75479c] text-white shadow-2xs'
                                      : busyList.length > 0
                                        ? 'bg-purple-50 border-purple-200 text-[#75479c] hover:border-[#75479c]'
                                        : 'bg-[#f7f9fc] border-[#dce4f0] text-[#071936] hover:border-[#0b74b0]'
                                  }`}
                                >
                                  <div className="font-mono text-[11.5px] font-bold leading-tight">
                                    {pump.name}
                                  </div>
                                  {busyList.length > 0 && (
                                    <div
                                      className={`font-mono text-[9.5px] leading-tight mt-0.5 ${
                                        isPicked ? 'text-purple-100' : 'text-[#75479c]'
                                      }`}
                                    >
                                      {busyList.length} active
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
                  disabled={!selectedInboundPump || busyAction === `arrive-${selectedInboundTrip.id}`}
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
            )}
          </AnimatePresence>
        </section>

        {/* Lane 2: Unloading Bay & Completion Release */}
        <section className="lg:col-span-6 bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
          <div className="p-5 border-b border-[#dce4f0] space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#071936]">02. Unloading Completion</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Acknowledged vehicles pending unload at {activePoint.name} — close once pour finishes.
                </p>
              </div>
              <span className="font-mono text-xs font-bold text-[#75479c] tabular-nums shrink-0">
                {arrivedAtPoint.length} pending unload
              </span>
            </div>

            {/* Zone-Wise Pending to Unload After Acknowledge */}
            <div className="grid grid-cols-3 gap-2">
              {pendingUnloadByZone.map((z) => {
                const active = arrivedZoneFilter === z.id;
                return (
                  <button
                    key={z.id}
                    type="button"
                    onClick={() => setArrivedZoneFilter(active ? 'ALL' : z.id)}
                    className={`px-3 py-2 rounded-md border text-left transition-colors cursor-pointer ${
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
                      {z.count} {z.count === 1 ? 'TM' : 'TMs'} pending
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
          </div>

          {filteredArrivedAtPoint.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <Truck className="w-7 h-7 text-slate-300 mx-auto" />
              <div className="text-sm font-semibold text-[#071936]">
                {arrivedZoneFilter !== 'ALL'
                  ? `No vehicles pending unload in ${arrivedZoneFilter} Zone`
                  : `${activePoint.name} is open`}
              </div>
              <p className="text-xs text-slate-500 max-w-xs mx-auto">
                {arrivedZoneFilter !== 'ALL'
                  ? 'Click the active zone button above to view all acknowledged mixers.'
                  : 'Acknowledge an arriving transit mixer and select its pump in step 01 to move it into unloading.'}
              </p>
            </div>
          ) : (
            <>
              <div className="divide-y divide-[#eaf0f8]">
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

              {selectedArrivedTrip && (
                <div className="p-5 border-t border-[#dce4f0] bg-[#f7f9fc] space-y-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#75479c]">Selected Arrived Mixer</span>
                    <span className="font-mono font-bold text-[#071936]">
                      {selectedArrivedTrip.tmNumber} · {selectedArrivedTrip.quantityM3.toFixed(1)} m³
                    </span>
                  </div>

                  {/* Allow confirming or switching Pump at Unloading Completion */}
                  <div className="bg-white border border-[#dce4f0] rounded-md p-3 space-y-2">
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
                      className="w-full min-h-[40px] px-3 py-1.5 font-mono text-xs font-semibold bg-[#f7f9fc] border border-[#c6d4e8] rounded-md text-[#071936] focus:outline-none focus:bg-white focus:border-[#75479c]"
                    >
                      <option value="">
                        Select Pump (PUMP 1 – PUMP {UNLOADING_PUMPS.length})...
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
            </>
          )}

          {completedAtPoint.length > 0 && (
            <div className="border-t border-[#dce4f0] px-5 py-4 space-y-2.5 bg-white">
              <div className="text-xs font-bold text-slate-500">
                Completed at {activePoint.name} ({completedAtPoint.length})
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
                      {trip.pumpName && (
                        <>
                          {' · '}
                          <span className="font-mono font-semibold text-[#75479c]">
                            {trip.pumpName} ({trip.zone})
                          </span>
                        </>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono font-medium text-emerald-700 tabular-nums">
                        Closed {formatShortTime(trip.completedAt ? new Date(trip.completedAt) : null)}
                      </span>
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
