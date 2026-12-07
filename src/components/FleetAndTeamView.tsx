import { useMemo, useState } from 'react';
import { ArrowUpRight, Check, Copy, Link2, Search } from 'lucide-react';
import { RMX_PLANTS, UNLOADING_POINTS } from '../constants/stations';
import type { MixerRecord } from '../types/domain';

interface FleetAndTeamViewProps {
  mixers: MixerRecord[];
  onOpenStation: (stationId: string) => void;
}

export function FleetAndTeamView({ mixers, onOpenStation }: FleetAndTeamViewProps) {
  const [fleetFilter, setFleetFilter] = useState<'ALL' | 'AVAILABLE' | 'IN_TRANSIT' | 'ARRIVED'>('ALL');
  const [fleetSearch, setFleetSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filteredMixers = useMemo(() => {
    const q = fleetSearch.trim().toLowerCase();
    return mixers
      .filter((m) => {
        if (fleetFilter !== 'ALL' && m.status !== fleetFilter) return false;
        if (q && !m.tmNumber.toLowerCase().includes(q) && !m.tmId.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.totalVolumeM3 - a.totalVolumeM3);
  }, [mixers, fleetFilter, fleetSearch]);

  const counts = useMemo(() => {
    let available = 0;
    let inTransit = 0;
    let arrived = 0;
    for (const m of mixers) {
      if (m.status === 'AVAILABLE') available += 1;
      else if (m.status === 'IN_TRANSIT') inTransit += 1;
      else if (m.status === 'ARRIVED') arrived += 1;
    }
    const total = Math.max(1, mixers.length);
    return {
      available,
      inTransit,
      arrived,
      availablePct: (available / total) * 100,
      inTransitPct: (inTransit / total) * 100,
      arrivedPct: (arrived / total) * 100,
    };
  }, [mixers]);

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
      <section className="bg-white border border-[#e4e4df] rounded-lg overflow-hidden">
        <div className="p-5 sm:p-6 border-b border-[#e4e4df] space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div>
              <h1 className="text-lg font-bold text-[#121315] tracking-[-0.02em]">
                Transit Mixer Fleet Lock Ledger
              </h1>
              <p className="text-xs text-zinc-500 mt-0.5">
                Every mixer locks atomically during transit and unloading, then unlocks for dispatch
                from any RMX plant once closed.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-1 p-1 bg-[#f4f4f1] rounded-md">
                {(
                  [
                    { id: 'ALL', label: `All (${mixers.length})` },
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
                        ? 'bg-white text-[#121315] font-semibold shadow-2xs'
                        : 'text-zinc-600 hover:text-[#121315]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={fleetSearch}
                  onChange={(e) => setFleetSearch(e.target.value)}
                  placeholder="Search TM..."
                  className="w-44 min-h-[36px] pl-8.5 pr-3 py-1.5 text-xs bg-[#f4f4f1] border border-[#e4e4df] rounded-md focus:outline-none focus:bg-white focus:border-[#121315]"
                />
              </div>
            </div>
          </div>

          {mixers.length > 0 && (
            <div className="space-y-1.5">
              <div className="w-full h-2 bg-[#efefe9] rounded-full overflow-hidden flex">
                <div
                  className="h-full bg-emerald-600 transition-all duration-300"
                  style={{ width: `${counts.availablePct}%` }}
                />
                <div
                  className="h-full bg-[#121315] transition-all duration-300"
                  style={{ width: `${counts.inTransitPct}%` }}
                />
                <div
                  className="h-full bg-indigo-600 transition-all duration-300"
                  style={{ width: `${counts.arrivedPct}%` }}
                />
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-zinc-500 font-mono tabular-nums">
                <span className="text-emerald-700 font-semibold">
                  {counts.available} available
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-[#121315] font-semibold">{counts.inTransit} in transit</span>
                <span aria-hidden="true">·</span>
                <span className="text-indigo-700 font-semibold">{counts.arrived} unloading</span>
              </div>
            </div>
          )}
        </div>

        {filteredMixers.length === 0 ? (
          <div className="p-12 text-center text-sm text-zinc-500">
            No transit mixers registered in the fleet yet. Mixers register automatically upon first
            dispatch.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[13.5px]">
              <thead>
                <tr className="border-b border-[#e4e4df] bg-[#fafaf8] text-[11.5px] font-semibold text-zinc-500">
                  <th className="py-3 px-5">TM Plate</th>
                  <th className="py-3 px-4">Lock State</th>
                  <th className="py-3 px-4">Active Trip</th>
                  <th className="py-3 px-4">Last RMX Plant</th>
                  <th className="py-3 px-4">Last Unloading Point</th>
                  <th className="py-3 px-4 text-right">Trips</th>
                  <th className="py-3 px-5 text-right">Cumulative m³</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#efefe9]">
                {filteredMixers.map((mixer) => (
                  <tr key={mixer.tmId} className="hover:bg-[#fafaf8] transition-colors">
                    <td className="py-3 px-5 font-mono font-bold text-[#121315]">
                      {mixer.tmNumber}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`text-xs font-semibold ${
                          mixer.status === 'AVAILABLE'
                            ? 'text-emerald-700'
                            : mixer.status === 'IN_TRANSIT'
                              ? 'text-blue-700'
                              : 'text-indigo-700'
                        }`}
                      >
                        {mixer.status === 'AVAILABLE'
                          ? 'Available · Ready'
                          : mixer.status === 'IN_TRANSIT'
                            ? 'Locked · In Transit'
                            : 'Locked · Unloading'}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-zinc-600">
                      {mixer.activeTripId || '—'}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs font-medium text-[#121315]">
                      {mixer.lastPlantId || '—'}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs font-medium text-[#121315]">
                      {mixer.lastPointId || '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-zinc-700">
                      {mixer.totalTrips}
                    </td>
                    <td className="py-3 px-5 text-right font-mono font-bold tabular-nums text-[#121315]">
                      {mixer.totalVolumeM3.toFixed(1)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Direct Zero-Login Station Links Directory */}
      <section className="bg-white border border-[#e4e4df] rounded-lg overflow-hidden">
        <div className="p-5 sm:px-6 border-b border-[#e4e4df] flex items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Link2 className="w-4 h-4 text-[#e54d2e] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-bold text-[#121315]">
                Direct Station Links · Zero-Login Auto-Identification
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                Bookmark or print a station URL at each RMX batching cabin or pump bay so the
                station opens pre-locked with zero sign-in friction.
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[#e4e4df]">
          <div className="p-5 sm:p-6 space-y-3">
            <h3 className="text-xs font-bold text-zinc-500">10 RMX Dispatch Plants</h3>
            <div className="divide-y divide-[#efefe9]">
              {RMX_PLANTS.map((plant) => (
                <div
                  key={plant.id}
                  className="py-2.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-mono font-bold text-[#121315]">{plant.id}</span>
                    <span className="text-zinc-600"> · {plant.name}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenStation(plant.id)}
                      className="min-h-[32px] px-2.5 py-1 font-medium text-[#121315] bg-[#f4f4f1] hover:bg-zinc-200/80 rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>Open</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyLink(plant.id)}
                      className="min-h-[32px] px-2.5 py-1 font-semibold text-[#e54d2e] bg-[#e54d2e]/[0.08] hover:bg-[#e54d2e]/[0.15] rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer"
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
            <h3 className="text-xs font-bold text-zinc-500">5 Unloading Points</h3>
            <div className="divide-y divide-[#efefe9]">
              {UNLOADING_POINTS.map((point) => (
                <div
                  key={point.id}
                  className="py-2.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-mono font-bold text-[#121315]">{point.id}</span>
                    <span className="text-zinc-600"> · {point.name}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenStation(point.id)}
                      className="min-h-[32px] px-2.5 py-1 font-medium text-[#121315] bg-[#f4f4f1] hover:bg-zinc-200/80 rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>Open</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyLink(point.id)}
                      className="min-h-[32px] px-2.5 py-1 font-semibold text-[#e54d2e] bg-[#e54d2e]/[0.08] hover:bg-[#e54d2e]/[0.15] rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer"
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
