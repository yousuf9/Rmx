import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertCircle, Check, CheckCircle2, Copy, Factory, Minus, Plus, Send, Trash2 } from 'lucide-react';
import {
  CONFIRMED_TM_NUMBERS,
  formatShortTime,
  getPlantById,
  normalizeTmId,
  PRESET_QUANTITIES,
  RMX_PLANTS,
} from '../constants/stations';
import { deleteTrip, dispatchTransitMixer } from '../lib/api';
import type { MixerRecord, TripRecord } from '../types/domain';

interface DispatcherViewProps {
  selectedPlantId: string;
  stationLockedByUrl: boolean;
  onSelectPlant: (plantId: string) => void;
  operatorName: string;
  onChangeOperatorName: (name: string) => void;
  trips: TripRecord[];
  mixers: MixerRecord[];
}

export function DispatcherView({
  selectedPlantId,
  stationLockedByUrl,
  onSelectPlant,
  operatorName,
  onChangeOperatorName,
  trips,
  mixers,
}: DispatcherViewProps) {
  const [tmNumber, setTmNumber] = useState('');
  const [quantity, setQuantity] = useState('7.5');
  const [driverMobile, setDriverMobile] = useState('');
  const [notes, setNotes] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [deletingTripId, setDeletingTripId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastReceipt, setLastReceipt] = useState<TripRecord | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const [tmSeriesFilter, setTmSeriesFilter] = useState<'ALL' | 'AP39' | 'AP07' | 'TG' | 'TS08' | 'KA01'>('ALL');

  const activePlant = getPlantById(selectedPlantId) || RMX_PLANTS[0];
  const normalizedInputTm = normalizeTmId(tmNumber);

  const mixerById = useMemo(() => {
    const map = new Map<string, MixerRecord>();
    for (const m of mixers) {
      map.set(m.tmId, m);
    }
    return map;
  }, [mixers]);

  const confirmedFleetItems = useMemo(() => {
    return CONFIRMED_TM_NUMBERS.map((plate) => {
      const tmId = normalizeTmId(plate);
      const live = mixerById.get(tmId);
      return {
        tmId,
        tmNumber: plate,
        status: live?.status ?? ('AVAILABLE' as const),
        activeTripId: live?.activeTripId ?? '',
        totalTrips: live?.totalTrips ?? 0,
      };
    });
  }, [mixerById]);

  const matchingMixer = useMemo(() => {
    if (!normalizedInputTm) return null;
    return mixerById.get(normalizedInputTm) ?? null;
  }, [mixerById, normalizedInputTm]);

  const isMixerLocked = Boolean(matchingMixer && matchingMixer.status !== 'AVAILABLE');

  const filteredFleetOptions = useMemo(() => {
    return confirmedFleetItems.filter((item) => {
      if (tmSeriesFilter === 'AP39' && !item.tmNumber.startsWith('AP39')) return false;
      if (tmSeriesFilter === 'AP07' && !item.tmNumber.startsWith('AP07')) return false;
      if (tmSeriesFilter === 'TG' && !item.tmNumber.startsWith('TG')) return false;
      if (tmSeriesFilter === 'TS08' && !item.tmNumber.startsWith('TS08')) return false;
      if (tmSeriesFilter === 'KA01' && !item.tmNumber.startsWith('KA01')) return false;
      if (normalizedInputTm && !item.tmId.includes(normalizedInputTm)) return false;
      return true;
    });
  }, [confirmedFleetItems, tmSeriesFilter, normalizedInputTm]);

  const availableConfirmedCount = useMemo(
    () => confirmedFleetItems.filter((item) => item.status === 'AVAILABLE').length,
    [confirmedFleetItems],
  );

  const plantTrips = useMemo(() => {
    return trips
      .filter((t) => t.plantId === activePlant.id)
      .sort((a, b) => Date.parse(b.dispatchedAt) - Date.parse(a.dispatchedAt))
      .slice(0, 12);
  }, [trips, activePlant.id]);

  const plantStats = useMemo(() => {
    let volume = 0;
    let inTransit = 0;
    for (const t of trips) {
      if (t.plantId === activePlant.id) {
        volume += t.quantityM3;
        if (t.status === 'IN_TRANSIT') inTransit += 1;
      }
    }
    return { volume, inTransit };
  }, [trips, activePlant.id]);

  const stepQuantity = (delta: number) => {
    const current = Number(quantity) || 0;
    const next = Math.min(15, Math.max(0.5, Number((current + delta).toFixed(1))));
    setQuantity(String(next));
  };

  const handleCopyTripCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // ignore if clipboard blocked
    }
  };

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isMixerLocked) return;

    if (normalizedInputTm.length < 2) {
      setError('Select or enter a valid TM registration number (e.g. AP39WF7188).');
      return;
    }

    const parsedQty = Number(quantity);
    if (!Number.isFinite(parsedQty) || parsedQty < 0.1 || parsedQty > 15) {
      setError('Enter a concrete volume between 0.1 and 15.0 m³.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const result = await dispatchTransitMixer({
        tmNumber,
        quantityM3: parsedQty,
        plantId: activePlant.id,
        dispatcherName: operatorName || `${activePlant.id} Operator`,
        driverMobile,
        notes,
      });
      setLastReceipt(result.trip);
      setTmNumber('');
      setDriverMobile('');
      setNotes('');
    } catch (err) {
      const e2 = err as Error;
      setError(e2.message || 'Unable to dispatch transit mixer.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteTrip = async (trip: TripRecord) => {
    setDeletingTripId(trip.id);
    setError(null);
    try {
      await deleteTrip(trip.id);
      if (lastReceipt?.id === trip.id) {
        setLastReceipt(null);
      }
    } catch (err) {
      const e2 = err as Error;
      setError(e2.message || 'Unable to delete trip entry.');
    } finally {
      setDeletingTripId(null);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Primary Dispatch Console */}
      <div className="lg:col-span-7 space-y-5">
        {/* Adani Cement Plant Identity Hero Banner */}
        <section className="relative bg-[#071936] text-blue-50 rounded-lg border border-[#14305c] overflow-hidden shadow-xs">
          <img
            src="/src/assets/images/adani_rmx_dispatch_1796709442884.jpg"
            alt="Transit mixer truck positioned beneath RMX concrete batching silo bay"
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
              <div className="flex items-center gap-2 text-xs text-sky-300/90 font-medium">
                <Factory className="w-3.5 h-3.5 text-sky-400" />
                <span>
                  {stationLockedByUrl
                    ? 'Batching Plant Auto-Identified via Station Link'
                    : 'Adani RMX Plant Dispatch Station'}
                </span>
              </div>
              <h1 className="text-xl sm:text-2xl font-bold text-white tracking-[-0.02em]">
                <span className="font-mono text-sky-300">{activePlant.id}</span> ·{' '}
                {activePlant.name}
              </h1>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-blue-200/85">
                <span className="font-mono">
                  {activePlant.vendorCode
                    ? `Vendor Code: ${activePlant.vendorCode}`
                    : 'Confirmed Trading Plant'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-white font-semibold tabular-nums">
                  {plantStats.volume.toFixed(1)} m³ dispatched ({plantStats.inTransit} in transit)
                </span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 shrink-0">
              {!stationLockedByUrl && (
                <div>
                  <label
                    htmlFor="plant-switch"
                    className="block text-[11px] font-medium text-blue-200/80 mb-1"
                  >
                    RMX Plant ({RMX_PLANTS.length} Confirmed)
                  </label>
                  <select
                    id="plant-switch"
                    value={activePlant.id}
                    onChange={(e) => onSelectPlant(e.target.value)}
                    className="min-h-[40px] max-w-[280px] px-3 py-1.5 text-xs font-medium bg-[#0b2349]/90 border border-white/20 rounded-md text-white focus:outline-none focus:border-sky-300"
                  >
                    {RMX_PLANTS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.id} · {p.name}
                        {p.vendorCode ? ` (${p.vendorCode})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label
                  htmlFor="dispatcher-name"
                  className="block text-[11px] font-medium text-blue-200/80 mb-1"
                >
                  Dispatcher Name
                </label>
                <input
                  id="dispatcher-name"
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

        {/* Animated Digital Weighbridge Dispatch Ticket */}
        <AnimatePresence>
          {lastReceipt && (
            <motion.section
              key={lastReceipt.id}
              initial={{ opacity: 0, y: -10, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.985 }}
              transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
              className="bg-white border border-emerald-300 rounded-lg overflow-hidden shadow-xs"
            >
              <div className="px-5 py-3.5 bg-emerald-50/85 border-b border-dashed border-emerald-300 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span className="text-sm font-bold text-emerald-950">
                    Dispatch Slip Issued — In Transit
                  </span>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleCopyTripCode(lastReceipt.tripCode)}
                    className="text-xs font-semibold text-emerald-800 hover:text-emerald-950 inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedCode ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedCode ? 'Copied' : 'Copy Trip ID'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setLastReceipt(null)}
                    className="text-xs font-medium text-slate-500 hover:text-[#071936] cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </div>

              <div className="p-5 grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div>
                  <div className="text-[11px] font-medium text-slate-500">Trip ID</div>
                  <div className="font-mono text-sm font-bold text-[#071936] tabular-nums mt-0.5">
                    {lastReceipt.tripCode}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-medium text-slate-500">TM Plate</div>
                  <div className="font-mono text-sm font-bold text-[#071936] mt-0.5">
                    {lastReceipt.tmNumber}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-medium text-slate-500">Load Volume</div>
                  <div className="font-mono text-sm font-bold text-[#071936] tabular-nums mt-0.5">
                    {lastReceipt.quantityM3.toFixed(1)} m³
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-medium text-slate-500">Dispatch Timestamp</div>
                  <div className="font-mono text-sm font-bold text-[#071936] tabular-nums mt-0.5">
                    {formatShortTime(new Date(lastReceipt.dispatchedAt))}
                  </div>
                </div>
              </div>
            </motion.section>
          )}
        </AnimatePresence>

        {/* Tactile Dispatch Capture Form */}
        <section className="bg-white border border-[#dce4f0] rounded-lg p-5 sm:p-6 shadow-2xs">
          <form onSubmit={handleDispatch} className="space-y-6">
            {/* TM Registration Plate Input + Confirmed Fleet Selector */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="tm-number" className="text-sm font-bold text-[#071936]">
                  TM Registration Number
                </label>
                {matchingMixer && matchingMixer.status === 'AVAILABLE' ? (
                  <span className="text-xs font-semibold text-emerald-700">
                    Available · {matchingMixer.totalTrips} prior{' '}
                    {matchingMixer.totalTrips === 1 ? 'trip' : 'trips'}
                  </span>
                ) : (
                  <span className="font-mono text-[11.5px] text-slate-500 tabular-nums">
                    {availableConfirmedCount} / {CONFIRMED_TM_NUMBERS.length} confirmed TMs ready
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <input
                  id="tm-number"
                  type="text"
                  required
                  autoComplete="off"
                  placeholder="Type or select TM (e.g. AP39WF7188)"
                  value={tmNumber}
                  onChange={(e) => {
                    setTmNumber(e.target.value.toUpperCase());
                    setError(null);
                  }}
                  maxLength={24}
                  className="sm:col-span-7 min-h-[52px] px-4 py-3 font-mono text-lg sm:text-xl font-bold tracking-[0.05em] bg-[#f7f9fc] border border-[#c6d4e8] rounded-md text-[#071936] placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#0b74b0] uppercase"
                />

                <select
                  aria-label="Select confirmed TM registration number"
                  value={
                    CONFIRMED_TM_NUMBERS.includes(tmNumber.trim().toUpperCase())
                      ? tmNumber.trim().toUpperCase()
                      : ''
                  }
                  onChange={(e) => {
                    if (!e.target.value) return;
                    setTmNumber(e.target.value);
                    setError(null);
                  }}
                  className="sm:col-span-5 min-h-[52px] px-3 py-2.5 font-mono text-xs font-semibold bg-white border border-[#c6d4e8] rounded-md text-[#071936] focus:outline-none focus:border-[#0b74b0]"
                >
                  <option value="">Select TM ({CONFIRMED_TM_NUMBERS.length} Confirmed)</option>
                  {confirmedFleetItems.map((item) => (
                    <option
                      key={item.tmId}
                      value={item.tmNumber}
                      disabled={item.status !== 'AVAILABLE'}
                    >
                      {item.tmNumber}
                      {item.status === 'IN_TRANSIT'
                        ? ' — In Transit'
                        : item.status === 'ARRIVED'
                          ? ' — Unloading'
                          : ''}
                    </option>
                  ))}
                </select>
              </div>

              {isMixerLocked && matchingMixer && (
                <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-md flex items-start gap-2.5 text-xs text-rose-950">
                  <AlertCircle className="w-4 h-4 text-[#bd3861] shrink-0 mt-0.5" />
                  <span>
                    <strong className="font-mono">{matchingMixer.tmNumber}</strong> is currently{' '}
                    <strong>
                      {matchingMixer.status === 'IN_TRANSIT' ? 'IN TRANSIT' : 'UNLOADING ON SITE'}
                    </strong>{' '}
                    on Trip{' '}
                    <span className="font-mono font-semibold">{matchingMixer.activeTripId}</span>.
                    Dispatch unlocks automatically once site unloading is completed.
                  </span>
                </div>
              )}

              <div className="p-3 bg-[#f7f9fc] border border-[#dce4f0] rounded-md space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1">
                    {(['ALL', 'AP39', 'AP07', 'TG', 'TS08', 'KA01'] as const).map((series) => (
                      <button
                        key={series}
                        type="button"
                        onClick={() => setTmSeriesFilter(series)}
                        className={`px-2.5 py-1 font-mono text-[11px] font-semibold rounded-[5px] transition-colors cursor-pointer ${
                          tmSeriesFilter === series
                            ? 'bg-[#071936] text-white'
                            : 'bg-white text-slate-600 border border-[#dce4f0] hover:border-[#0b74b0]'
                        }`}
                      >
                        {series === 'ALL' ? `All (${CONFIRMED_TM_NUMBERS.length})` : series}
                      </button>
                    ))}
                  </div>
                  {tmNumber && (
                    <button
                      type="button"
                      onClick={() => {
                        setTmNumber('');
                        setError(null);
                      }}
                      className="text-[11px] font-semibold text-[#0b74b0] hover:text-[#071936] cursor-pointer"
                    >
                      Show all TMs
                    </button>
                  )}
                </div>

                {filteredFleetOptions.length === 0 ? (
                  <div className="py-3 text-center text-xs text-slate-500">
                    No confirmed TM matching &ldquo;{tmNumber}&rdquo; in this series — you can still
                    dispatch a custom TM registration number directly.
                  </div>
                ) : (
                  <div className="max-h-[184px] overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-1.5 pr-0.5">
                    {filteredFleetOptions.map((item) => {
                      const isSelected = normalizedInputTm === item.tmId;
                      const locked = item.status !== 'AVAILABLE';
                      return (
                        <button
                          key={item.tmId}
                          type="button"
                          disabled={locked}
                          onClick={() => {
                            setTmNumber(item.tmNumber);
                            setError(null);
                          }}
                          className={`min-h-[36px] px-2.5 py-1.5 font-mono text-xs font-semibold rounded-md border text-left flex items-center justify-between gap-1.5 transition-colors ${
                            locked
                              ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                              : isSelected
                                ? 'bg-[#071936] border-[#071936] text-white cursor-pointer'
                                : 'bg-white border-[#dce4f0] text-[#071936] hover:border-[#0b74b0] hover:text-[#0b74b0] cursor-pointer'
                          }`}
                        >
                          <span className="truncate">{item.tmNumber}</span>
                          {locked && (
                            <span
                              className={`text-[9.5px] font-sans font-bold shrink-0 ${
                                item.status === 'IN_TRANSIT' ? 'text-[#0b74b0]' : 'text-[#75479c]'
                              }`}
                            >
                              {item.status === 'IN_TRANSIT' ? 'EN ROUTE' : 'AT BAY'}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Drum Load Volume Presets + Stepper */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <label htmlFor="quantity-m3" className="text-sm font-bold text-[#071936]">
                  Concrete Volume (m³)
                </label>
                <span className="font-mono text-xs text-slate-500 tabular-nums">
                  Drum range 0.5 – 15.0 m³
                </span>
              </div>

              <div className="grid grid-cols-5 gap-2">
                {PRESET_QUANTITIES.map((preset) => {
                  const active = Number(quantity) === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setQuantity(String(preset))}
                      className={`min-h-[46px] font-mono text-sm font-bold rounded-md border transition-colors duration-150 cursor-pointer tabular-nums ${
                        active
                          ? 'bg-[#071936] text-white border-[#071936]'
                          : 'bg-white text-[#071936] border-[#c6d4e8] hover:border-[#0b74b0]'
                      }`}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => stepQuantity(-0.5)}
                  aria-label="Decrease volume by 0.5 m3"
                  className="min-h-[48px] min-w-[48px] bg-[#f3f6fb] border border-[#c6d4e8] hover:border-[#0b74b0] rounded-md flex items-center justify-center text-[#071936] cursor-pointer"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <div className="relative flex-1">
                  <input
                    id="quantity-m3"
                    type="number"
                    step="any"
                    min="0.1"
                    max="15"
                    required
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    className="w-full min-h-[48px] px-4 pr-12 py-2.5 font-mono text-lg font-bold text-center bg-[#f7f9fc] border border-[#c6d4e8] rounded-md text-[#071936] focus:outline-none focus:bg-white focus:border-[#0b74b0] tabular-nums"
                  />
                  <span className="font-mono text-xs font-semibold text-slate-500 absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none">
                    m³
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => stepQuantity(0.5)}
                  aria-label="Increase volume by 0.5 m3"
                  className="min-h-[48px] min-w-[48px] bg-[#f3f6fb] border border-[#c6d4e8] hover:border-[#0b74b0] rounded-md flex items-center justify-center text-[#071936] cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Optional Driver Mobile & Mix Note */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="driver-mobile" className="block text-xs font-bold text-[#071936]">
                  Driver Mobile <span className="font-normal text-slate-500">(Optional)</span>
                </label>
                <input
                  id="driver-mobile"
                  type="tel"
                  placeholder="+91 98201 00000"
                  value={driverMobile}
                  onChange={(e) => setDriverMobile(e.target.value)}
                  maxLength={24}
                  className="w-full min-h-[46px] px-3.5 py-2.5 font-mono text-sm bg-[#f7f9fc] border border-[#c6d4e8] rounded-md focus:outline-none focus:bg-white focus:border-[#0b74b0]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="dispatch-notes" className="block text-xs font-bold text-[#071936]">
                  Mix Grade / Slump <span className="font-normal text-slate-500">(Optional)</span>
                </label>
                <input
                  id="dispatch-notes"
                  type="text"
                  placeholder="M40 · Slump 140mm"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  maxLength={200}
                  className="w-full min-h-[46px] px-3.5 py-2.5 text-sm bg-[#f7f9fc] border border-[#c6d4e8] rounded-md focus:outline-none focus:bg-white focus:border-[#0b74b0]"
                />
              </div>
            </div>

            {error && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-md text-sm text-[#bd3861]">
                {error}
              </div>
            )}

            <motion.button
              type="submit"
              whileTap={{ scale: 0.985 }}
              disabled={submitting || isMixerLocked}
              className="w-full min-h-[56px] px-6 py-3.5 bg-adani-spectrum hover:brightness-110 text-white text-base font-display font-bold tracking-[0.02em] rounded-md disabled:opacity-45 disabled:cursor-not-allowed transition-all duration-150 flex items-center justify-center gap-2.5 cursor-pointer shadow-sm"
            >
              <Send className="w-4 h-4" />
              <span>{submitting ? 'DISPATCHING...' : 'DISPATCH TM'}</span>
            </motion.button>
          </form>
        </section>
      </div>

      {/* Right Column: Plant Dispatch Log */}
      <aside className="lg:col-span-5 bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
        <div className="px-5 py-4 border-b border-[#dce4f0] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-[#071936]">
              Plant Dispatch Log · <span className="font-mono text-[#0b74b0]">{activePlant.id}</span>
            </h2>
            <p className="text-xs text-slate-500">Live status of recent loads from this plant</p>
          </div>
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            {plantTrips.length} loads
          </span>
        </div>

        {plantTrips.length === 0 ? (
          <div className="p-10 text-center space-y-1.5">
            <div className="text-sm font-semibold text-[#071936]">
              No loads dispatched from {activePlant.id}
            </div>
            <p className="text-xs text-slate-500">
              Enter a TM registration plate and tap <strong>DISPATCH TM</strong> to log the first
              trip.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#eaf0f8]">
            {plantTrips.map((trip) => (
              <div
                key={trip.id}
                className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-[#f7faff] transition-colors"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-bold text-[#071936]">
                      {trip.tmNumber}
                    </span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono text-xs font-semibold text-slate-700 tabular-nums">
                      {trip.quantityM3.toFixed(1)} m³
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5 truncate">
                    <span className="font-mono">{trip.tripCode}</span> ·{' '}
                    <span className="font-mono tabular-nums">
                      {formatShortTime(new Date(trip.dispatchedAt))}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <div className="text-right">
                    <div
                      className={`text-xs font-semibold ${
                        trip.status === 'IN_TRANSIT'
                          ? 'text-[#0b74b0]'
                          : trip.status === 'ARRIVED'
                            ? 'text-[#75479c]'
                            : 'text-emerald-700'
                      }`}
                    >
                      {trip.status === 'IN_TRANSIT'
                        ? 'In Transit'
                        : trip.status === 'ARRIVED'
                          ? `At ${trip.unloadingPointId}`
                          : 'Completed'}
                    </div>
                    {trip.unloadingPointName && (
                      <div className="text-[11px] text-slate-500 truncate max-w-[130px]">
                        {trip.unloadingPointName}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteTrip(trip)}
                    disabled={deletingTripId === trip.id}
                    title={`Delete ${trip.tmNumber} (${trip.tripCode})`}
                    aria-label={`Delete entry ${trip.tmNumber} (${trip.tripCode})`}
                    className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-md text-slate-400 hover:text-[#bd3861] hover:bg-rose-50 transition-colors disabled:opacity-45 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </aside>
    </div>
  );
}
