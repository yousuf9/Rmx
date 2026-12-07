import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, MapPin, Search, Truck } from 'lucide-react';
import {
  formatDuration,
  formatShortTime,
  getPointById,
  UNLOADING_POINTS,
} from '../constants/stations';
import { acknowledgeArrival, completeUnloading } from '../lib/api';
import type { ProjectConfig, TripRecord } from '../types/domain';

interface ReceiverViewProps {
  selectedPointId: string;
  stationLockedByUrl: boolean;
  onSelectPoint: (pointId: string) => void;
  operatorName: string;
  onChangeOperatorName: (name: string) => void;
  trips: TripRecord[];
  config: ProjectConfig;
  onRequirePin: () => void;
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
      await acknowledgeArrival({
        tripId: trip.id,
        pointId: activePoint.id,
        receiverName: operatorName || `${activePoint.id} Receiver`,
      });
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
      await completeUnloading(trip.id);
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

  return (
    <div className="space-y-6">
      {/* Deep Basalt Unloading Point Identity Strip */}
      <section className="bg-[#121315] text-zinc-100 rounded-lg border border-zinc-800 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <MapPin className="w-3.5 h-3.5 text-[#e54d2e]" />
            <span>
              {stationLockedByUrl
                ? 'Unloading Point Auto-Identified via Station Link'
                : 'Site Receipt & Unloading Bay'}
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-[-0.02em]">
            <span className="font-mono text-[#e54d2e]">{activePoint.id}</span> · {activePoint.name}
          </h1>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-zinc-400">
            <span>{activePoint.pumpRef}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-zinc-200 font-semibold tabular-nums">
              {pointDeliveredM3.toFixed(1)} / {activePoint.targetM3.toLocaleString()} m³ placed
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{arrivedAtPoint.length} unloading now</span>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2 shrink-0">
          {!stationLockedByUrl && (
            <div>
              <label
                htmlFor="point-switch"
                className="block text-[11px] font-medium text-zinc-400 mb-1"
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
                className="min-h-[40px] px-3 py-1.5 text-xs font-medium bg-[#1b1d21] border border-zinc-700 rounded-md text-zinc-100 focus:outline-none focus:border-zinc-400"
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
              className="block text-[11px] font-medium text-zinc-400 mb-1"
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
              className="w-full sm:w-36 min-h-[40px] px-3 py-1.5 text-xs font-medium bg-[#1b1d21] border border-zinc-700 rounded-md text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-zinc-400"
            />
          </div>
        </div>
      </section>

      {feedback && (
        <div
          className={`px-5 py-3.5 rounded-lg border text-sm flex items-start justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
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
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Lane 1: Inbound Arrival Verification */}
        <section className="lg:col-span-6 bg-white border border-[#e4e4df] rounded-lg overflow-hidden">
          <div className="p-5 border-b border-[#e4e4df] space-y-3.5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#121315]">01. Acknowledge Arrival</h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Search arriving TM registration number, verify trip details, and confirm arrival.
                </p>
              </div>
              <span className="font-mono text-xs font-semibold text-zinc-500 tabular-nums shrink-0">
                {inboundTrips.length} inbound
              </span>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTm}
                onChange={(e) => {
                  setSearchTm(e.target.value.toUpperCase());
                  setSelectedInboundId(null);
                }}
                placeholder="Search TM plate (e.g. 4021)..."
                className="w-full min-h-[50px] pl-10 pr-4 py-2.5 font-mono text-base font-bold bg-[#fafaf8] border border-[#d1d1ca] rounded-md text-[#121315] placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-[#121315] uppercase"
              />
            </div>
          </div>

          <div className="divide-y divide-[#efefe9] max-h-[340px] overflow-y-auto">
            {inboundTrips.length === 0 ? (
              <div className="p-10 text-center text-sm text-zinc-500">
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
                  <button
                    key={trip.id}
                    type="button"
                    onClick={() => setSelectedInboundId(trip.id)}
                    className={`w-full text-left px-5 py-3.5 transition-colors duration-150 flex items-center justify-between gap-3 cursor-pointer ${
                      isSelected
                        ? 'bg-[#121315] text-white'
                        : isOverdue
                          ? 'bg-red-50/70 hover:bg-red-50'
                          : 'hover:bg-[#fafaf8]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-mono text-sm font-bold ${
                            isSelected ? 'text-white' : 'text-[#121315]'
                          }`}
                        >
                          {trip.tmNumber}
                        </span>
                        <span className={isSelected ? 'text-zinc-500' : 'text-zinc-300'}>·</span>
                        <span
                          className={`font-mono text-xs font-semibold tabular-nums ${
                            isSelected ? 'text-zinc-200' : 'text-zinc-700'
                          }`}
                        >
                          {trip.quantityM3.toFixed(1)} m³
                        </span>
                      </div>
                      <div
                        className={`text-xs mt-0.5 truncate ${
                          isSelected ? 'text-zinc-400' : 'text-zinc-500'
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
                              ? 'text-red-300'
                              : 'text-red-700'
                            : isSelected
                              ? 'text-white'
                              : 'text-[#121315]'
                        }`}
                      >
                        {formatDuration(elapsedMs)}
                      </div>
                      <div
                        className={`text-[11px] ${
                          isOverdue
                            ? isSelected
                              ? 'text-red-300 font-semibold'
                              : 'text-red-600 font-semibold'
                            : isSelected
                              ? 'text-zinc-400'
                              : 'text-zinc-500'
                        }`}
                      >
                        {isOverdue ? 'OVERDUE' : 'In transit'}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {selectedInboundTrip && (
            <div className="p-5 border-t border-[#e4e4df] bg-[#fafaf8] space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-zinc-600">
                  Trip Verification Manifest
                </span>
                <span className="font-mono text-xs font-bold text-[#121315]">
                  {selectedInboundTrip.tripCode}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3.5 text-sm">
                <div>
                  <div className="text-[11px] text-zinc-500">TM Plate</div>
                  <div className="font-mono font-bold text-[#121315]">
                    {selectedInboundTrip.tmNumber}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-zinc-500">Load Volume</div>
                  <div className="font-mono font-bold text-[#121315] tabular-nums">
                    {selectedInboundTrip.quantityM3.toFixed(1)} m³
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-zinc-500">Origin RMX Plant</div>
                  <div className="font-semibold text-[#121315]">
                    {selectedInboundTrip.plantId} · {selectedInboundTrip.plantName}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-zinc-500">Dispatched At</div>
                  <div className="font-mono font-semibold text-[#121315] tabular-nums">
                    {formatShortTime(new Date(selectedInboundTrip.dispatchedAt))}
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={busyAction === `arrive-${selectedInboundTrip.id}`}
                onClick={() => handleAcknowledgeArrival(selectedInboundTrip)}
                className="w-full min-h-[54px] px-5 py-3 bg-[#121315] hover:bg-zinc-800 text-white text-sm font-display font-bold tracking-[0.02em] rounded-md active:scale-[0.995] disabled:opacity-60 transition-all cursor-pointer"
              >
                {busyAction === `arrive-${selectedInboundTrip.id}`
                  ? 'RECORDING ARRIVAL...'
                  : `ACKNOWLEDGE ARRIVAL AT ${activePoint.id}`}
              </button>
            </div>
          )}
        </section>

        {/* Lane 2: Unloading Bay & Completion Release */}
        <section className="lg:col-span-6 bg-white border border-[#e4e4df] rounded-lg overflow-hidden">
          <div className="p-5 border-b border-[#e4e4df] flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#121315]">02. Unloading Completion</h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                Select an arrived mixer at {activePoint.id} once concrete discharge finishes.
              </p>
            </div>
            <span className="font-mono text-xs font-bold text-indigo-700 tabular-nums shrink-0">
              {arrivedAtPoint.length} at bay
            </span>
          </div>

          {arrivedAtPoint.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <Truck className="w-7 h-7 text-zinc-300 mx-auto" />
              <div className="text-sm font-semibold text-[#121315]">
                Unloading bay {activePoint.id} is open
              </div>
              <p className="text-xs text-zinc-500 max-w-xs mx-auto">
                Acknowledge an arriving transit mixer in step 01 to move it into this bay.
              </p>
            </div>
          ) : (
            <>
              <div className="divide-y divide-[#efefe9]">
                {arrivedAtPoint.map((trip) => {
                  const arrivedMs = trip.arrivedAt ? Date.parse(trip.arrivedAt) : nowMs;
                  const onSiteMs = Math.max(0, nowMs - arrivedMs);
                  const isSelected = selectedArrivedTrip?.id === trip.id;

                  return (
                    <button
                      key={trip.id}
                      type="button"
                      onClick={() => setSelectedArrivedId(trip.id)}
                      className={`w-full text-left px-5 py-4 transition-colors duration-150 flex items-center justify-between gap-3 cursor-pointer ${
                        isSelected ? 'bg-indigo-50/80' : 'hover:bg-[#fafaf8]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-sm font-bold text-[#121315]">
                            {trip.tmNumber}
                          </span>
                          <span className="text-zinc-300">·</span>
                          <span className="font-mono text-xs font-bold text-[#121315] tabular-nums">
                            {trip.quantityM3.toFixed(1)} m³
                          </span>
                        </div>
                        <div className="text-xs text-zinc-500 mt-0.5">
                          <span className="font-mono">{trip.tripCode}</span> · {trip.plantId} ·
                          Arrived{' '}
                          <span className="font-mono tabular-nums">
                            {formatShortTime(trip.arrivedAt ? new Date(trip.arrivedAt) : null)}
                          </span>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="font-mono text-sm font-bold text-indigo-700 tabular-nums">
                          {formatDuration(onSiteMs)}
                        </div>
                        <div className="text-[11px] text-zinc-500">Bay stopwatch</div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {selectedArrivedTrip && (
                <div className="p-5 border-t border-[#e4e4df] bg-[#fafaf8] space-y-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-zinc-600">Selected Arrived Mixer</span>
                    <span className="font-mono font-bold text-[#121315]">
                      {selectedArrivedTrip.tmNumber} · {selectedArrivedTrip.quantityM3.toFixed(1)} m³
                    </span>
                  </div>

                  <p className="text-xs text-zinc-600 leading-relaxed">
                    Completing unloading logs the completion timestamp, closes Trip{' '}
                    <span className="font-mono font-semibold text-[#121315]">
                      {selectedArrivedTrip.tripCode}
                    </span>
                    , and immediately releases{' '}
                    <strong className="font-mono text-[#121315]">
                      {selectedArrivedTrip.tmNumber}
                    </strong>{' '}
                    so any of the 10 RMX plants can dispatch it again.
                  </p>

                  <button
                    type="button"
                    disabled={busyAction === `complete-${selectedArrivedTrip.id}`}
                    onClick={() => handleCompleteUnloading(selectedArrivedTrip)}
                    className="w-full min-h-[54px] px-5 py-3 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-display font-bold tracking-[0.02em] rounded-md active:scale-[0.995] disabled:opacity-60 transition-all cursor-pointer"
                  >
                    {busyAction === `complete-${selectedArrivedTrip.id}`
                      ? 'CLOSING TRIP...'
                      : 'UNLOADING COMPLETED'}
                  </button>
                </div>
              )}
            </>
          )}

          {completedAtPoint.length > 0 && (
            <div className="border-t border-[#e4e4df] px-5 py-4 space-y-2.5 bg-white">
              <div className="text-xs font-bold text-zinc-500">
                Completed at {activePoint.id} ({completedAtPoint.length})
              </div>
              <div className="space-y-2">
                {completedAtPoint.slice(0, 4).map((trip) => (
                  <div
                    key={trip.id}
                    className="flex items-center justify-between text-xs text-zinc-600"
                  >
                    <div>
                      <span className="font-mono font-bold text-[#121315]">{trip.tmNumber}</span> ·{' '}
                      <span className="font-mono">{trip.plantId}</span> ·{' '}
                      <span className="font-mono tabular-nums">{trip.quantityM3.toFixed(1)} m³</span>
                    </div>
                    <span className="font-mono font-medium text-emerald-700 tabular-nums">
                      Closed {formatShortTime(trip.completedAt ? new Date(trip.completedAt) : null)}
                    </span>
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
