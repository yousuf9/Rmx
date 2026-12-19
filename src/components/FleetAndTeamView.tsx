import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowUpRight, Check, Copy, Link2, Search } from 'lucide-react';
import {
  CONFIRMED_TM_NUMBERS,
  normalizeTmId,
  RMX_PLANTS,
  UNLOADING_POINTS,
} from '../constants/stations';
import type { MixerRecord, TripRecord } from '../types/domain';

interface FleetAndTeamViewProps {
  mixers: MixerRecord[];
  trips: TripRecord[];
  onOpenStation: (stationId: string) => void;
}

export function FleetAndTeamView({ mixers, trips, onOpenStation }: FleetAndTeamViewProps) {
  const [fleetFilter, setFleetFilter] = useState<'ALL' | 'AVAILABLE' | 'IN_TRANSIT' | 'ARRIVED'>('ALL');
  const [fleetSearch, setFleetSearch] = useState('');
  const [visibleFleetLimit, setVisibleFleetLimit] = useState(60);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    setVisibleFleetLimit(60);
  }, [fleetFilter, fleetSearch]);

  const activeTripById = useMemo(() => {
    const map = new Map<string, TripRecord>();
    for (const t of trips) {
      if (t.status !== 'COMPLETED') {
        map.set(t.id, t);
      }
    }
    return map;
  }, [trips]);

  const mergedMixers = useMemo(() => {
    const byId = new Map<string, MixerRecord>();
    for (const m of mixers) {
      if (m.status !== 'AVAILABLE' && (!m.activeTripId || !activeTripById.has(m.activeTripId))) {
        byId.set(m.tmId, { ...m, status: 'AVAILABLE', activeTripId: '' });
      } else {
        byId.set(m.tmId, m);
      }
    }
    for (const t of activeTripById.values()) {
      const existing = byId.get(t.tmId);
      if (!existing || existing.status === 'AVAILABLE') {
        byId.set(t.tmId, {
          tmId: t.tmId,
          tmNumber: t.tmNumber,
          status: t.status === 'ARRIVED' ? 'ARRIVED' : 'IN_TRANSIT',
          activeTripId: t.id,
          lastPlantId: t.plantId,
          lastPointId: t.unloadingPointId,
          totalTrips: existing?.totalTrips ?? 0,
          totalVolumeM3: existing?.totalVolumeM3 ?? 0,
          updatedAt: t.updatedAt,
        });
      }
    }
    const list: MixerRecord[] = CONFIRMED_TM_NUMBERS.map((tmNumber) => {
      const tmId = normalizeTmId(tmNumber);
      const live = byId.get(tmId);
      if (live) {
        byId.delete(tmId);
        return live;
      }
      return {
        tmId,
        tmNumber,
        status: 'AVAILABLE',
        activeTripId: '',
        lastPlantId: '',
        lastPointId: '',
        totalTrips: 0,
        totalVolumeM3: 0,
        updatedAt: '',
      };
    });
    for (const extra of byId.values()) {
      list.push(extra);
    }
    return list;
  }, [mixers, activeTripById]);

  const filteredMixers = useMemo(() => {
    const q = fleetSearch.trim().toLowerCase();
    return mergedMixers
      .filter((m) => {
        if (fleetFilter !== 'ALL' && m.status !== fleetFilter) return false;
        if (q && !m.tmNumber.toLowerCase().includes(q) && !m.tmId.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const lockRank = (s: MixerRecord['status']) =>
          s === 'IN_TRANSIT' ? 0 : s === 'ARRIVED' ? 1 : 2;
        if (lockRank(a.status) !== lockRank(b.status)) {
          return lockRank(a.status) - lockRank(b.status);
        }
        if (b.totalVolumeM3 !== a.totalVolumeM3) {
          return b.totalVolumeM3 - a.totalVolumeM3;
        }
        return a.tmNumber.localeCompare(b.tmNumber);
      });
  }, [mergedMixers, fleetFilter, fleetSearch]);

  const counts = useMemo(() => {
    let available = 0;
    let inTransit = 0;
    let arrived = 0;
    for (const m of mergedMixers) {
      if (m.status === 'AVAILABLE') available += 1;
      else if (m.status === 'IN_TRANSIT') inTransit += 1;
      else if (m.status === 'ARRIVED') arrived += 1;
    }
    const total = Math.max(1, mergedMixers.length);
    return {
      available,
      inTransit,
      arrived,
      availablePct: (available / total) * 100,
      inTransitPct: (inTransit / total) * 100,
      arrivedPct: (arrived / total) * 100,
    };
  }, [mergedMixers]);

  const handleCopyLink = async (stationId: string) => {
    const url = `${window.location.origin}${window.location.pathname}?station=${stationId}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(stationId);
      window.setTimeout(() => setCopiedId((prev) => (prev === stationId ? null : prev)), 2000);
    } catch {
      // Clipboard fallback ignored if blocked in iframe
    }
  };

  return (
    <div className="space-y-6">
      {/* Fleet Utilization Summary & Lock Ledger */}
      <section className="bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
        <div className="h-[3px] w-full bg-adani-spectrum" aria-hidden="true" />
        <div className="p-5 sm:p-6 border-b border-[#dce4f0] space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div>
              <h1 className="text-lg font-bold text-[#071936] tracking-[-0.02em]">
                Transit Mixer Fleet Lock Ledger
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Every mixer locks atomically during transit and unloading, then unlocks for dispatch
                from any RMX plant once closed.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-1 p-1 bg-[#f3f6fb] rounded-md">
                {(
                  [
                    { id: 'ALL', label: `All (${mergedMixers.length})` },
                    { id: 'AVAILABLE', label: `Available (${counts.available})` },
                    { id: 'IN_TRANSIT', label: `In Transit (${counts.inTransit})` },
                    { id: 'ARRIVED', label: `Unloading (${counts.arrived})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFleetFilter(tab.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-[5px] transition-colors whitespace-nowrap cursor-pointer ${
                      fleetFilter === tab.id
                        ? 'bg-white text-[#071936] font-semibold shadow-2xs'
                        : 'text-slate-600 hover:text-[#071936]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={fleetSearch}
                  onChange={(e) => setFleetSearch(e.target.value)}
                  placeholder="Search TM..."
                  className="w-44 min-h-[36px] pl-8.5 pr-3 py-1.5 text-xs bg-[#f3f6fb] border border-[#dce4f0] rounded-md focus:outline-none focus:bg-white focus:border-[#0b74b0]"
                />
              </div>
            </div>
          </div>

          {mergedMixers.length > 0 && (
            <div className="space-y-1.5">
              <div className="w-full h-2.5 bg-[#eaf0f8] rounded-full overflow-hidden flex">
                <motion.div
                  initial={false}
                  animate={{ width: `${counts.availablePct}%` }}
                  transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                  className="h-full bg-emerald-600"
                />
                <motion.div
                  initial={false}
                  animate={{ width: `${counts.inTransitPct}%` }}
                  transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                  className="h-full bg-[#0b74b0]"
                />
                <motion.div
                  initial={false}
                  animate={{ width: `${counts.arrivedPct}%` }}
                  transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                  className="h-full bg-[#75479c]"
                />
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-slate-500 font-mono tabular-nums">
                <span className="text-emerald-700 font-semibold">
                  {counts.available} available
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-[#0b74b0] font-semibold">{counts.inTransit} in transit</span>
                <span aria-hidden="true">·</span>
                <span className="text-[#75479c] font-semibold">{counts.arrived} unloading</span>
              </div>
            </div>
          )}
        </div>

        {filteredMixers.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500">
            No transit mixers registered in the fleet yet. Mixers register automatically upon first
            dispatch.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[13.5px]">
              <thead>
                <tr className="border-b border-[#dce4f0] bg-[#f7f9fc] text-[11.5px] font-semibold text-slate-500">
                  <th className="py-3 px-5">TM Plate</th>
                  <th className="py-3 px-4">Lock State</th>
                  <th className="py-3 px-4">Active Trip</th>
                  <th className="py-3 px-4">Last RMX Plant</th>
                  <th className="py-3 px-4">Last Unloading Point</th>
                  <th className="py-3 px-4 text-right">Trips</th>
                  <th className="py-3 px-5 text-right">Cumulative m³</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eaf0f8]">
                {filteredMixers.slice(0, visibleFleetLimit).map((mixer) => (
                  <tr key={mixer.tmId} className="hover:bg-[#f7faff] transition-colors">
                    <td className="py-3 px-5 font-mono font-bold text-[#071936]">
                      {mixer.tmNumber}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`text-xs font-semibold ${
                          mixer.status === 'AVAILABLE'
                            ? 'text-emerald-700'
                            : mixer.status === 'IN_TRANSIT'
                              ? 'text-[#0b74b0]'
                              : 'text-[#75479c]'
                        }`}
                      >
                        {mixer.status === 'AVAILABLE'
                          ? 'Available · Ready'
                          : mixer.status === 'IN_TRANSIT'
                            ? 'Locked · In Transit'
                            : 'Locked · Unloading'}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600">
                      {mixer.activeTripId || '—'}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs font-medium text-[#071936]">
                      {mixer.lastPlantId || '—'}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs font-medium text-[#071936]">
                      {mixer.lastPointId || '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {mixer.totalTrips}
                    </td>
                    <td className="py-3 px-5 text-right font-mono font-bold tabular-nums text-[#071936]">
                      {mixer.totalVolumeM3.toFixed(1)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {filteredMixers.length > visibleFleetLimit && (
              <div className="px-5 py-3.5 border-t border-[#eaf0f8] bg-[#f7f9fc] flex flex-wrap items-center justify-between gap-3 text-xs">
                <span className="text-slate-600 font-mono tabular-nums">
                  Showing {visibleFleetLimit} of {filteredMixers.length} transit mixers
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setVisibleFleetLimit((prev) => prev + 60)}
                    className="min-h-[34px] px-3.5 py-1.5 font-semibold text-[#071936] bg-white border border-[#c6d4e8] hover:border-[#0b74b0] rounded-md cursor-pointer"
                  >
                    Show 60 More ({filteredMixers.length - visibleFleetLimit} remaining)
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisibleFleetLimit(filteredMixers.length)}
                    className="min-h-[34px] px-3 py-1.5 font-semibold text-[#0b74b0] hover:text-[#071936] cursor-pointer"
                  >
                    Show All
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Direct Zero-Login Station Links Directory */}
      <section className="bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
        <div className="p-5 sm:px-6 border-b border-[#dce4f0] flex items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Link2 className="w-4 h-4 text-[#0b74b0] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-bold text-[#071936]">
                Direct Station Links · Zero-Login Auto-Identification
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Bookmark or print a station URL at each RMX batching cabin or pump bay so the
                station opens pre-locked with zero sign-in friction.
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[#dce4f0]">
          <div className="p-5 sm:p-6 space-y-3">
            <h3 className="text-xs font-bold text-slate-500">
              {RMX_PLANTS.length} RMX Dispatch Plants
            </h3>
            <div className="divide-y divide-[#eaf0f8]">
              {RMX_PLANTS.map((plant) => (
                <div
                  key={plant.id}
                  className="py-2.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-mono font-bold text-[#071936]">{plant.id}</span>
                    <span className="text-slate-700 font-medium"> · {plant.name}</span>
                    {plant.vendorCode && (
                      <span className="ml-1.5 font-mono text-[11px] text-slate-500">
                        ({plant.vendorCode})
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenStation(plant.id)}
                      className="min-h-[32px] px-2.5 py-1 font-medium text-[#071936] bg-[#f3f6fb] hover:bg-[#e7effa] rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>Open</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyLink(plant.id)}
                      className="min-h-[32px] px-2.5 py-1 font-semibold text-[#0b74b0] bg-[#0b74b0]/10 hover:bg-[#0b74b0]/18 rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedId === plant.id ? (
                        <>
                          <Check className="w-3 h-3" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy Link</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="p-5 sm:p-6 space-y-3">
            <h3 className="text-xs font-bold text-slate-500">
              {UNLOADING_POINTS.length === 1 ? UNLOADING_POINTS[0].name : `${UNLOADING_POINTS.length} Unloading Points`}
            </h3>
            <div className="divide-y divide-[#eaf0f8]">
              {UNLOADING_POINTS.map((point) => (
                <div
                  key={point.id}
                  className="py-2.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-mono font-bold text-[#071936]">{point.id}</span>
                    <span className="text-slate-600"> · {point.name}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenStation(point.id)}
                      className="min-h-[32px] px-2.5 py-1 font-medium text-[#071936] bg-[#f3f6fb] hover:bg-[#e7effa] rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>Open</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyLink(point.id)}
                      className="min-h-[32px] px-2.5 py-1 font-semibold text-[#75479c] bg-[#75479c]/10 hover:bg-[#75479c]/18 rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedId === point.id ? (
                        <>
                          <Check className="w-3 h-3" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy Link</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
