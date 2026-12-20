import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  CheckCircle2,
  MapPin,
  Phone,
  RotateCcw,
  Truck,
  X,
} from 'lucide-react';
import {
  formatDuration,
  formatShortTime,
  getPumpsByZone,
  RMX_PLANTS,
  UNLOADING_POINTS,
  UNLOADING_PUMPS,
  UNLOADING_ZONES,
} from '../constants/stations';
import type { TripRecord } from '../types/domain';

export type EnrichedControlTrip = TripRecord & {
  dispatchMs: number;
  transitMs: number;
  unloadingMs: number;
  isOverdue: boolean;
  isWarning: boolean;
  overdueByMin: number;
  slaRatio: number;
};

interface LiveTransitFlowGraphicProps {
  trips: EnrichedControlTrip[];
  targetVolumeM3: number;
  completedM3: number;
  activeM3: number;
  selectedPlantFilter: string;
  selectedZoneFilter: string;
  onSelectPlant: (plantId: string) => void;
  onSelectZone: (zone: string) => void;
  onAcknowledgeArrival: (
    trip: EnrichedControlTrip,
    pointId: string,
    pumpId: string,
  ) => Promise<void>;
  onCompleteUnloading: (trip: EnrichedControlTrip) => Promise<void>;
  onUpdateTripPump: (trip: EnrichedControlTrip, pumpId: string) => Promise<void>;
  onRevealContact: (tripId: string) => Promise<void>;
  contactCache: Record<string, string | null>;
  busyTripId: string | null;
}

function cubicPoint(
  t: number,
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  p3: [number, number],
): [number, number] {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;
  return [
    uuu * p0[0] + 3 * uu * t * p1[0] + 3 * u * tt * p2[0] + ttt * p3[0],
    uuu * p0[1] + 3 * uu * t * p1[1] + 3 * u * tt * p2[1] + ttt * p3[1],
  ];
}

export function LiveTransitFlowGraphic({
  trips,
  targetVolumeM3,
  completedM3,
  activeM3,
  selectedPlantFilter,
  selectedZoneFilter,
  onSelectPlant,
  onSelectZone,
  onAcknowledgeArrival,
  onCompleteUnloading,
  onUpdateTripPump,
  onRevealContact,
  contactCache,
  busyTripId,
}: LiveTransitFlowGraphicProps) {
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null);
  const [hoveredTripId, setHoveredTripId] = useState<string | null>(null);
  const [assignPumpId, setAssignPumpId] = useState<string>(UNLOADING_PUMPS[0]?.id || 'PUMP-01');

  const { inTransitTrips, arrivedTrips, plantMetrics, zoneMetrics } = useMemo(() => {
    const inTransit: EnrichedControlTrip[] = [];
    const arrived: EnrichedControlTrip[] = [];
    const plantBuckets = new Map<string, { transitCount: number; overdueCount: number; totalVol: number }>();
    const zoneBuckets = new Map<
      string,
      { zoneMixers: EnrichedControlTrip[]; unloadingM3: number; completedCount: number; placedM3: number }
    >();
    let totalZonePlacedRaw = 0;

    for (const t of trips) {
      let pb = plantBuckets.get(t.plantId);
      if (!pb) {
        pb = { transitCount: 0, overdueCount: 0, totalVol: 0 };
        plantBuckets.set(t.plantId, pb);
      }
      pb.totalVol += t.quantityM3;

      if (t.status === 'IN_TRANSIT') {
        inTransit.push(t);
        pb.transitCount += 1;
        if (t.isOverdue) pb.overdueCount += 1;
      } else if (t.status === 'ARRIVED') {
        arrived.push(t);
        if (t.zone) {
          let zb = zoneBuckets.get(t.zone);
          if (!zb) {
            zb = { zoneMixers: [], unloadingM3: 0, completedCount: 0, placedM3: 0 };
            zoneBuckets.set(t.zone, zb);
          }
          zb.zoneMixers.push(t);
          zb.unloadingM3 += t.quantityM3;
        }
      } else if (t.status === 'COMPLETED' && t.zone) {
        totalZonePlacedRaw += t.quantityM3;
        let zb = zoneBuckets.get(t.zone);
        if (!zb) {
          zb = { zoneMixers: [], unloadingM3: 0, completedCount: 0, placedM3: 0 };
          zoneBuckets.set(t.zone, zb);
        }
        zb.completedCount += 1;
        zb.placedM3 += t.quantityM3;
      }
    }

    inTransit.sort(
      (a, b) => Number(b.isOverdue) - Number(a.isOverdue) || b.transitMs - a.transitMs,
    );

    const pRows = RMX_PLANTS.map((p) => {
      const pb = plantBuckets.get(p.id);
      return {
        id: p.id,
        transitCount: pb?.transitCount ?? 0,
        overdueCount: pb?.overdueCount ?? 0,
        totalVol: pb?.totalVol ?? 0,
      };
    });
    const maxVol = Math.max(1, ...pRows.map((m) => m.totalVol));

    const totalZonePlaced = Math.max(1, totalZonePlacedRaw);
    const zRows = UNLOADING_ZONES.map((z) => {
      const zb = zoneBuckets.get(z.id);
      const zoneMixers = zb?.zoneMixers ?? [];
      const placedM3 = zb?.placedM3 ?? 0;
      return {
        ...z,
        zoneMixers,
        unloadingCount: zoneMixers.length,
        unloadingM3: zb?.unloadingM3 ?? 0,
        completedCount: zb?.completedCount ?? 0,
        placedM3,
        pct: Math.min(1, placedM3 / totalZonePlaced),
      };
    });

    return {
      inTransitTrips: inTransit,
      arrivedTrips: arrived,
      plantMetrics: pRows.map((m) => ({ ...m, share: m.totalVol / maxVol })),
      zoneMetrics: zRows,
    };
  }, [trips]);

  const plantY = (idx: number) => 36 + idx * 36;
  const zoneY = (idx: number) => 96 + idx * 126;

  const activeInspectTrip = useMemo(() => {
    const targetId = selectedTripId || hoveredTripId;
    if (!targetId) return null;
    return trips.find((t) => t.id === targetId && t.status !== 'COMPLETED') ?? null;
  }, [trips, selectedTripId, hoveredTripId]);

  const pourPct = Math.min(1, completedM3 / Math.max(1, targetVolumeM3));
  const committedPct = Math.min(1, (completedM3 + activeM3) / Math.max(1, targetVolumeM3));
  const monolithTop = 34;
  const monolithHeight = 376;
  const monolithBottom = monolithTop + monolithHeight;
  const pouredFillH = Math.max(completedM3 > 0 ? 4 : 0, pourPct * monolithHeight);
  const committedFillH = Math.max(activeM3 > 0 ? 6 : 0, committedPct * monolithHeight);

  const hasFilter = selectedPlantFilter !== 'ALL' || selectedZoneFilter !== 'ALL';

  return (
    <section className="bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
      {/* Corridor Header Bar */}
      <div className="px-5 py-4 border-b border-[#dce4f0] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-sm font-bold text-[#071936]">
              Interactive Continuous Concrete Corridor · {RMX_PLANTS.length} RMX Plants →{' '}
              {UNLOADING_POINTS[0]?.name || 'Unloading point'} (SOUTH · EAST · NORTH) →{' '}
              {targetVolumeM3.toLocaleString()} m³ Monolith
            </h2>
            {hasFilter && (
              <button
                type="button"
                onClick={() => {
                  if (selectedPlantFilter !== 'ALL') onSelectPlant('ALL');
                  if (selectedZoneFilter !== 'ALL') onSelectZone('ALL');
                }}
                className="text-[11px] font-semibold text-[#0b74b0] hover:text-[#071936] inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Clear station filter</span>
              </button>
            )}
          </div>
          <p className="text-xs text-slate-500">
            Click any RMX plant, transit mixer, or unloading zone (SOUTH, EAST, NORTH) to filter or
            assign a pump directly from the corridor
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11.5px] font-medium text-slate-600 shrink-0">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-1 rounded-full bg-[#38bdf8]" aria-hidden="true" />
            <span>Nominal Transit</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-1 rounded-full bg-amber-500" aria-hidden="true" />
            <span>Watch SLA</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-1 rounded-full bg-[#f43f5e]" aria-hidden="true" />
            <span>Overdue Issue</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-1 rounded-full bg-[#9362bf]" aria-hidden="true" />
            <span>Zone Unloading</span>
          </span>
        </div>
      </div>

      {/* Deep Navy Live Digital Twin Canvas */}
      <div className="relative bg-gradient-to-b from-[#06152d] via-[#081c3b] to-[#0b2349] px-3 sm:px-5 pt-5 pb-4 overflow-x-auto">
        <div className="min-w-[880px]">
          <svg
            viewBox="0 0 1080 444"
            className="w-full h-auto block select-none"
            role="img"
            aria-label={`Interactive concrete supply flow from ${RMX_PLANTS.length} RMX batching plants to SOUTH, EAST, and NORTH unloading zones and continuous pour monolith`}
          >
            <defs>
              <linearGradient id="adaniCorridorGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#0b74b0" stopOpacity="0.95" />
                <stop offset="52%" stopColor="#75479c" stopOpacity="0.95" />
                <stop offset="100%" stopColor="#bd3861" stopOpacity="0.95" />
              </linearGradient>
              <linearGradient id="adaniPourVertical" x1="0%" y1="100%" x2="0%" y2="0%">
                <stop offset="0%" stopColor="#0b74b0" />
                <stop offset="55%" stopColor="#75479c" />
                <stop offset="100%" stopColor="#bd3861" />
              </linearGradient>
              <linearGradient id="corridorIdleGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#1b3563" stopOpacity="0.4" />
                <stop offset="50%" stopColor="#283f6e" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#353162" stopOpacity="0.4" />
              </linearGradient>
              <pattern
                id="monolithHatch"
                width="8"
                height="8"
                patternTransform="rotate(45 0 0)"
                patternUnits="userSpaceOnUse"
              >
                <rect width="8" height="8" fill="#10366e" />
                <line x1="0" y1="0" x2="0" y2="8" stroke="#38bdf8" strokeWidth="2" strokeOpacity="0.35" />
              </pattern>
              <filter id="nodeGlow" x="-40%" y="-40%" width="180%" height="180%">
                <feGaussianBlur stdDeviation="3" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Stage Headers */}
            <text
              x="14"
              y="12"
              fill="#7da2d4"
              fontSize="9"
              fontWeight="700"
              fontFamily="JetBrains Mono, monospace"
              letterSpacing="0.06em"
            >
              {RMX_PLANTS.length} RMX PLANTS
            </text>
            <text
              x="475"
              y="12"
              textAnchor="middle"
              fill="#7da2d4"
              fontSize="9"
              fontWeight="700"
              fontFamily="JetBrains Mono, monospace"
              letterSpacing="0.06em"
            >
              LIVE TRANSIT CORRIDOR (NON-GPS SLA TIMELINE)
            </text>
            <text
              x="836"
              y="12"
              textAnchor="middle"
              fill="#c4b5fd"
              fontSize="9"
              fontWeight="700"
              fontFamily="JetBrains Mono, monospace"
              letterSpacing="0.06em"
            >
              UNLOADING POINT · 3 ZONES ({UNLOADING_PUMPS.length} PUMPS)
            </text>
            <text
              x="1014"
              y="12"
              textAnchor="middle"
              fill="#f9a8d4"
              fontSize="9"
              fontWeight="700"
              fontFamily="JetBrains Mono, monospace"
              letterSpacing="0.06em"
            >
              POUR MONOLITH
            </text>

            {/* Architectural Distance & SLA Reference Lines */}
            {[310, 430, 550, 675].map((xPos, i) => (
              <g key={xPos}>
                <line
                  x1={xPos}
                  y1={20}
                  x2={xPos}
                  y2={418}
                  stroke="#17305a"
                  strokeWidth="1"
                  strokeDasharray="3 5"
                />
                <text
                  x={xPos}
                  y={434}
                  textAnchor="middle"
                  fill="#6482b0"
                  fontSize="9"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {['25% SLA', '50% SLA', '75% WATCH', 'SITE GATE'][i]}
                </text>
              </g>
            ))}

            {/* Splines: 11 RMX Plants -> 3 Unloading Zones */}
            {RMX_PLANTS.map((plant, pIdx) => {
              const y1 = plantY(pIdx);
              const targetZoneIdx = Math.min(
                UNLOADING_ZONES.length - 1,
                Math.floor((pIdx * UNLOADING_ZONES.length) / RMX_PLANTS.length),
              );
              const targetZone = UNLOADING_ZONES[targetZoneIdx];
              const y2 = zoneY(targetZoneIdx);
              const pMetric = plantMetrics[pIdx];
              const hasActive = pMetric.transitCount > 0;
              const isFocused =
                (selectedPlantFilter === 'ALL' || selectedPlantFilter === plant.id) &&
                (selectedZoneFilter === 'ALL' || selectedZoneFilter === targetZone.id);

              return (
                <path
                  key={`bg-${plant.id}`}
                  d={`M 216 ${y1} C 380 ${y1}, 555 ${y2}, 735 ${y2}`}
                  fill="none"
                  stroke={
                    pMetric.overdueCount > 0
                      ? '#f43f5e'
                      : hasActive
                        ? 'url(#adaniCorridorGrad)'
                        : 'url(#corridorIdleGrad)'
                  }
                  strokeWidth={hasActive ? '2.2' : '1'}
                  strokeDasharray={hasActive ? '7 6' : undefined}
                  className={hasActive ? 'animate-flow-dash' : undefined}
                  opacity={!isFocused ? 0.16 : hasActive ? 0.85 : 0.6}
                />
              );
            })}

            {/* Collector Conduits: 3 Unloading Zones -> Continuous Pour Monolith */}
            {zoneMetrics.map((z, idx) => {
              const y = zoneY(idx);
              const isPouring = z.unloadingCount > 0;
              const isDone = z.placedM3 > 0;
              const targetY = Math.max(
                monolithTop + 28,
                Math.min(monolithBottom - 28, y),
              );
              return (
                <g key={`collect-${z.id}`}>
                  <path
                    d={`M 936 ${y} C 948 ${y}, 948 ${targetY}, 962 ${targetY}`}
                    fill="none"
                    stroke={isPouring ? '#c084fc' : isDone ? '#0b74b0' : '#1b3563'}
                    strokeWidth={isPouring ? '2.6' : isDone ? '1.6' : '1'}
                    strokeDasharray={isPouring ? '5 4' : undefined}
                    className={isPouring ? 'animate-concrete-stream' : undefined}
                    opacity={isPouring ? 0.95 : isDone ? 0.7 : 0.45}
                  />
                </g>
              );
            })}

            {/* Stage 1: 11 RMX Plants */}
            {RMX_PLANTS.map((plant, idx) => {
              const y = plantY(idx);
              const m = plantMetrics[idx];
              const selected = selectedPlantFilter === plant.id;
              const dimmed = selectedPlantFilter !== 'ALL' && !selected;

              return (
                <g
                  key={plant.id}
                  onClick={() => onSelectPlant(plant.id)}
                  className="cursor-pointer"
                  opacity={dimmed ? 0.35 : 1}
                >
                  <title>
                    {plant.id} · {plant.name}
                    {plant.vendorCode ? ` (Vendor Code: ${plant.vendorCode})` : ''}
                  </title>
                  <rect
                    x={12}
                    y={y - 13}
                    width={204}
                    height={26}
                    rx={5}
                    fill={selected ? '#133a75' : m.transitCount > 0 ? '#0d2b57' : '#091c3b'}
                    stroke={
                      m.overdueCount > 0
                        ? '#f43f5e'
                        : selected
                          ? '#38bdf8'
                          : m.transitCount > 0
                            ? '#0b74b0'
                            : '#1a3461'
                    }
                    strokeWidth={selected || m.overdueCount > 0 ? '1.6' : '1'}
                  />
                  {/* Silo fill indicator */}
                  <rect
                    x={16}
                    y={y + 8 - Math.max(2, Math.round(m.share * 16))}
                    width={4}
                    height={Math.max(2, Math.round(m.share * 16))}
                    rx={1.5}
                    fill={m.transitCount > 0 ? '#38bdf8' : '#3d5c91'}
                  />
                  <text
                    x={25}
                    y={y + 3.5}
                    fill="#ffffff"
                    fontSize="10"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {plant.id}
                  </text>
                  <text
                    x={66}
                    y={y + 3.5}
                    fill="#9db4d8"
                    fontSize="8.2"
                    fontFamily="DM Sans, sans-serif"
                  >
                    {plant.name.slice(0, 22)}
                  </text>
                  {m.transitCount > 0 ? (
                    <text
                      x={208}
                      y={y + 3.5}
                      textAnchor="end"
                      fill={m.overdueCount > 0 ? '#fda4af' : '#38bdf8'}
                      fontSize="9.5"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {m.transitCount} TM
                    </text>
                  ) : m.totalVol > 0 ? (
                    <text
                      x={208}
                      y={y + 3.5}
                      textAnchor="end"
                      fill="#6482b0"
                      fontSize="9"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {m.totalVol.toFixed(0)}m³
                    </text>
                  ) : null}
                </g>
              );
            })}

            {/* Stage 3: Zone-wise Unloading (SOUTH, EAST, NORTH) inside Unloading Point */}
            {zoneMetrics.map((z, idx) => {
              const y = zoneY(idx);
              const nodeH = 88;
              const nodeTop = y - nodeH / 2;
              const selected = selectedZoneFilter === z.id;
              const dimmed = selectedZoneFilter !== 'ALL' && !selected;
              const barW = Math.round(z.pct * 176);

              return (
                <g key={z.id} opacity={dimmed ? 0.35 : 1}>
                  <g
                    onClick={() => onSelectZone(z.id)}
                    className="cursor-pointer"
                  >
                    <rect
                      x={736}
                      y={nodeTop}
                      width={200}
                      height={nodeH}
                      rx={7}
                      fill={selected ? '#261e54' : z.unloadingCount > 0 ? '#1c1845' : '#091c3b'}
                      stroke={selected ? '#c084fc' : z.unloadingCount > 0 ? '#9362bf' : '#1a3461'}
                      strokeWidth={selected || z.unloadingCount > 0 ? '1.6' : '1'}
                    />

                    {/* Boom Pump Nozzle / Discharge Stream when Unloading in this Zone */}
                    {z.unloadingCount > 0 ? (
                      <g>
                        <circle cx={753} cy={y - 16} r={5} fill="#c084fc" />
                        <line
                          x1={753}
                          y1={y - 11}
                          x2={753}
                          y2={y + 16}
                          stroke="#e879f9"
                          strokeWidth="2.4"
                          strokeDasharray="3 3"
                          className="animate-concrete-stream"
                        />
                      </g>
                    ) : (
                      <circle cx={753} cy={y - 14} r={4.5} fill="#314c7a" />
                    )}

                    <text
                      x={765}
                      y={y - 14}
                      fill="#ffffff"
                      fontSize="12"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {z.id} ZONE
                    </text>
                    <text
                      x={924}
                      y={y - 14}
                      textAnchor="end"
                      fill="#9db4d8"
                      fontSize="9"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {z.pumpRange.replace(/PUMP /g, 'P')}
                    </text>

                    <text
                      x={765}
                      y={y + 3}
                      fill={z.unloadingCount > 0 ? '#e9d5ff' : '#7b96bf'}
                      fontSize="9.5"
                      fontWeight="600"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {z.unloadingCount > 0
                        ? `${z.unloadingCount} pending unload · ${z.unloadingM3.toFixed(1)} m³`
                        : '0 pending unload · Ready'}
                    </text>

                    <text
                      x={765}
                      y={y + 19}
                      fill="#bae6fd"
                      fontSize="9.5"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {z.placedM3.toFixed(1)} m³ placed · {z.completedCount} done
                    </text>

                    {/* Zone Concrete Share Hairline */}
                    <rect
                      x={748}
                      y={nodeTop + nodeH - 11}
                      width={176}
                      height={4}
                      rx={2}
                      fill="#10254a"
                    />
                    {barW > 0 && (
                      <rect
                        x={748}
                        y={nodeTop + nodeH - 11}
                        width={Math.max(4, barW)}
                        height={4}
                        rx={2}
                        fill="url(#adaniCorridorGrad)"
                      />
                    )}
                  </g>

                  {/* Clickable Arrived Mixer Badges Above the Zone Box */}
                  {z.zoneMixers.slice(0, 3).map((arrTrip, mIdx) => {
                    const isActiveInspect = activeInspectTrip?.id === arrTrip.id;
                    const bx = 738 + mIdx * 66;
                    const by = nodeTop - 20;
                    const label = arrTrip.pumpName
                      ? `${arrTrip.tmNumber.slice(-4)}·P${arrTrip.pumpName.replace('PUMP ', '')}`
                      : arrTrip.tmNumber.slice(-7);
                    return (
                      <g
                        key={arrTrip.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedTripId((prev) => (prev === arrTrip.id ? null : arrTrip.id));
                        }}
                        className="cursor-pointer"
                      >
                        <rect
                          x={bx}
                          y={by}
                          width={62}
                          height={15}
                          rx={3}
                          fill={isActiveInspect ? '#9333ea' : '#3b1c69'}
                          stroke={isActiveInspect ? '#ffffff' : '#c084fc'}
                          strokeWidth="1"
                        />
                        <text
                          x={bx + 31}
                          y={by + 10.5}
                          textAnchor="middle"
                          fill="#ffffff"
                          fontSize="8"
                          fontWeight="700"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {label}
                        </text>
                      </g>
                    );
                  })}
                </g>
              );
            })}

            {/* Stage 4: Cumulative Concrete Pour Monolith Vessel */}
            <g>
              <rect
                x={962}
                y={monolithTop}
                width={94}
                height={monolithHeight}
                rx={6}
                fill="#071630"
                stroke="#254478"
                strokeWidth="1.5"
              />

              {/* Committed Active Pipeline Layer */}
              {committedFillH > 0 && (
                <rect
                  x={965}
                  y={monolithBottom - Math.min(monolithHeight - 4, committedFillH)}
                  width={88}
                  height={Math.min(monolithHeight - 4, committedFillH)}
                  rx={3}
                  fill="url(#monolithHatch)"
                />
              )}

              {/* Placed Concrete Level */}
              {pouredFillH > 0 && (
                <rect
                  x={965}
                  y={monolithBottom - Math.min(monolithHeight - 4, pouredFillH)}
                  width={88}
                  height={Math.min(monolithHeight - 4, pouredFillH)}
                  rx={3}
                  fill="url(#adaniPourVertical)"
                />
              )}

              {/* Graduated Concrete Depth Ticks */}
              {[0.25, 0.5, 0.75].map((mark) => {
                const lineY = monolithBottom - mark * monolithHeight;
                return (
                  <g key={mark}>
                    <line
                      x1={964}
                      y1={lineY}
                      x2={1054}
                      y2={lineY}
                      stroke="#ffffff"
                      strokeOpacity="0.16"
                      strokeDasharray="2 3"
                    />
                    <text
                      x={1050}
                      y={lineY - 4}
                      textAnchor="end"
                      fill="#7da2d4"
                      fontSize="8"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {Math.round(targetVolumeM3 * mark).toLocaleString()}
                    </text>
                  </g>
                );
              })}

              {/* Animated Pouring Concrete Stream Inside Monolith When Active */}
              {(arrivedTrips.length > 0 || inTransitTrips.length > 0) && (
                <line
                  x1={1009}
                  y1={monolithTop + 8}
                  x2={1009}
                  y2={Math.max(monolithTop + 20, monolithBottom - pouredFillH)}
                  stroke={arrivedTrips.length > 0 ? '#e879f9' : '#38bdf8'}
                  strokeWidth={arrivedTrips.length > 0 ? '3' : '1.5'}
                  strokeDasharray="5 5"
                  className="animate-concrete-stream"
                  opacity={arrivedTrips.length > 0 ? 0.9 : 0.45}
                />
              )}

              {/* Monolith Live Volume Labels */}
              <text
                x={1009}
                y={monolithTop + 22}
                textAnchor="middle"
                fill="#9db4d8"
                fontSize="8.5"
                fontWeight="600"
                fontFamily="JetBrains Mono, monospace"
              >
                TARGET {(targetVolumeM3 / 1000).toFixed(1)}K m³
              </text>
              <text
                x={1009}
                y={monolithBottom - 24}
                textAnchor="middle"
                fill="#ffffff"
                fontSize="12.5"
                fontWeight="700"
                fontFamily="JetBrains Mono, monospace"
              >
                {completedM3.toFixed(1)}
              </text>
              <text
                x={1009}
                y={monolithBottom - 10}
                textAnchor="middle"
                fill="#bae6fd"
                fontSize="8.5"
                fontWeight="600"
                fontFamily="JetBrains Mono, monospace"
              >
                m³ UNLOADED
              </text>
            </g>

            {/* Stage 2: Live Moving Concrete Transit Mixer Vehicles Positioned on Bezier Corridors */}
            {inTransitTrips.map((trip, i) => {
              const pIdx = Math.max(
                0,
                RMX_PLANTS.findIndex((p) => p.id === trip.plantId),
              );
              const tZoneIdx = Math.min(
                UNLOADING_ZONES.length - 1,
                Math.floor((pIdx * UNLOADING_ZONES.length) / RMX_PLANTS.length),
              );
              const startY = plantY(pIdx);
              const endY = zoneY(tZoneIdx);

              // Progress along the Bezier corridor based on SLA elapsed % (clamped clear of plant & zone boxes)
              const progress = Math.min(0.94, Math.max(0.06, trip.slaRatio / 100));
              const [bx, by] = cubicPoint(
                progress,
                [288, startY],
                [410, startY],
                [540, endY],
                [666, endY],
              );
              const jitter = ((i % 3) - 1) * 14;
              const x = bx;
              const y = by + jitter;

              const strokeColor = trip.isOverdue
                ? '#f43f5e'
                : trip.isWarning
                  ? '#f59e0b'
                  : '#38bdf8';
              const drumFillColor = trip.isOverdue
                ? '#4c0519'
                : trip.isWarning
                  ? '#451a03'
                  : '#0c2d5c';
              const cabFillColor = trip.isOverdue
                ? '#881337'
                : trip.isWarning
                  ? '#92400e'
                  : '#0e4c8a';
              const subTextColor = trip.isOverdue
                ? '#fda4af'
                : trip.isWarning
                  ? '#fcd34d'
                  : '#7dd3fc';
              const isSelected = activeInspectTrip?.id === trip.id;

              const matchesFilter =
                (selectedPlantFilter === 'ALL' || selectedPlantFilter === trip.plantId) &&
                selectedZoneFilter === 'ALL';

              return (
                <motion.g
                  key={trip.id}
                  initial={{ opacity: 0, scale: 0.7 }}
                  animate={{ opacity: matchesFilter ? 1 : 0.25, scale: isSelected ? 1.08 : 1, x, y }}
                  transition={{ type: 'spring', stiffness: 160, damping: 22 }}
                  onMouseEnter={() => setHoveredTripId(trip.id)}
                  onMouseLeave={() =>
                    setHoveredTripId((prev) => (prev === trip.id ? null : prev))
                  }
                  onClick={() => {
                    setSelectedTripId((prev) => (prev === trip.id ? null : trip.id));
                  }}
                  className="cursor-pointer"
                >
                  <title>
                    {trip.tmNumber} · {trip.plantName} · {trip.quantityM3.toFixed(1)} m³ ·{' '}
                    {formatDuration(trip.transitMs)}
                  </title>

                  {trip.isOverdue && (
                    <motion.circle
                      cx={-4}
                      cy={-2}
                      r={28}
                      fill="none"
                      stroke="#f43f5e"
                      strokeWidth="1.5"
                      initial={{ scale: 0.8, opacity: 0.85 }}
                      animate={{ scale: 1.55, opacity: 0 }}
                      transition={{ duration: 1.8, repeat: Infinity, ease: 'easeOut' }}
                    />
                  )}

                  {/* Concrete Transit Mixer (TM) Vehicle */}
                  <g filter="url(#nodeGlow)">
                    {/* Rear Hopper & Discharge Chute */}
                    <path
                      d="M -64 -16 L -55 -16 L -53 -6 L -60 -2 L -66 -6 Z"
                      fill="#13315c"
                      stroke={strokeColor}
                      strokeWidth="1.1"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M -66 2 L -56 7 L -56 10 L -64 6 Z"
                      fill={strokeColor}
                      fillOpacity="0.85"
                    />

                    {/* Main Mixer Drum (Houses TM Number, Transit Time & Load Volume) */}
                    <path
                      d="M -55 -10 C -55 -18, -46 -22, -32 -22 L 12 -22 C 22 -22, 26 -16, 26 -7 L 26 5 C 26 10, 21 12, 12 12 L -44 12 C -52 12, -55 7, -55 -2 Z"
                      fill={drumFillColor}
                      stroke={isSelected ? '#ffffff' : strokeColor}
                      strokeWidth={isSelected ? '2.2' : '1.5'}
                    />

                    {/* Subtle Rotating Drum Rib Accent Stripes */}
                    <line
                      x1={-47}
                      y1={-19}
                      x2={-51}
                      y2={9}
                      stroke={strokeColor}
                      strokeOpacity="0.28"
                      strokeWidth="2"
                    />
                    <line
                      x1={19}
                      y1={-19}
                      x2={15}
                      y2={10}
                      stroke={strokeColor}
                      strokeOpacity="0.28"
                      strokeWidth="2"
                    />

                    {/* Forward Truck Cab */}
                    <path
                      d="M 28 -13 L 44 -13 C 47 -13, 49 -11, 51 -8 L 56 -1 C 58 1, 58 3, 58 6 L 58 12 L 28 12 Z"
                      fill={cabFillColor}
                      stroke={isSelected ? '#ffffff' : strokeColor}
                      strokeWidth={isSelected ? '2' : '1.4'}
                      strokeLinejoin="round"
                    />
                    {/* Cab Windshield */}
                    <path
                      d="M 39 -10 L 44 -10 C 46 -10, 48 -9, 49 -7 L 53 -1 L 39 -1 Z"
                      fill="#bae6fd"
                      fillOpacity="0.88"
                    />
                    {/* Cab Headlight */}
                    <rect
                      x={56}
                      y={5}
                      width={3}
                      height={3.5}
                      rx={1}
                      fill={trip.isOverdue ? '#fda4af' : '#fef08a'}
                    />

                    {/* Steel Chassis Rail */}
                    <rect
                      x={-55}
                      y={11.5}
                      width={113}
                      height={3.5}
                      rx={1.5}
                      fill="#071936"
                      stroke={strokeColor}
                      strokeOpacity="0.55"
                      strokeWidth="0.9"
                    />

                    {/* Rear Tandem Dual Wheels + Front Steer Wheel */}
                    {[-41, -24, 44].map((wx) => (
                      <g key={wx} transform={`translate(${wx}, 16.5)`}>
                        <circle r="5.2" fill="#040d1c" stroke={strokeColor} strokeWidth="1.2" />
                        <circle r="2.2" fill="#e2e8f0" />
                      </g>
                    ))}
                  </g>

                  {/* TM Details Rendered Inside the Mixer Drum */}
                  <text
                    x={-15}
                    y={-6.5}
                    textAnchor="middle"
                    fill="#ffffff"
                    fontSize="9.5"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {trip.tmNumber.slice(0, 11)}
                  </text>
                  <text
                    x={-15}
                    y={5.5}
                    textAnchor="middle"
                    fill={subTextColor}
                    fontSize="8.2"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {formatDuration(trip.transitMs)} · {trip.quantityM3.toFixed(1)}m³
                  </text>
                </motion.g>
              );
            })}
          </svg>
        </div>

        {/* Interactive Selected Mixer Command Inspector */}
        <div className="mt-3 pt-3 border-t border-white/10">
          {activeInspectTrip ? (
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 bg-[#092147] border border-white/15 rounded-md px-4 py-3 text-xs text-blue-100">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <span className="inline-flex items-center gap-1.5 font-mono font-bold text-white text-sm">
                  <Truck className="w-4 h-4 text-[#38bdf8]" />
                  {activeInspectTrip.tmNumber}
                </span>
                <span className="font-mono text-sky-300">{activeInspectTrip.tripCode}</span>
                <span aria-hidden="true">·</span>
                <span>
                  <strong className="text-white">{activeInspectTrip.plantId}</strong>{' '}
                  {activeInspectTrip.plantName}
                  {activeInspectTrip.pumpName
                    ? ` → ${activeInspectTrip.pumpName} (${activeInspectTrip.zone})`
                    : ''}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono font-bold text-white tabular-nums">
                  {activeInspectTrip.quantityM3.toFixed(1)} m³
                </span>
                {activeInspectTrip.batchNumber && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-sky-200">
                      Batch {activeInspectTrip.batchNumber}
                    </span>
                  </>
                )}
                {activeInspectTrip.temperatureC !== null && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-amber-300 tabular-nums">
                      {activeInspectTrip.temperatureC.toFixed(1)}°C
                    </span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span
                  className={`font-mono font-bold inline-flex items-center gap-1 tabular-nums ${
                    activeInspectTrip.isOverdue
                      ? 'text-rose-400'
                      : activeInspectTrip.status === 'ARRIVED'
                        ? 'text-purple-300'
                        : 'text-sky-300'
                  }`}
                >
                  {activeInspectTrip.isOverdue && <AlertTriangle className="w-3.5 h-3.5" />}
                  {activeInspectTrip.status === 'ARRIVED'
                    ? `Unloading ${formatDuration(activeInspectTrip.unloadingMs)}`
                    : `Transit ${formatDuration(activeInspectTrip.transitMs)}`}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-blue-200/75">
                  Dispatched {formatShortTime(new Date(activeInspectTrip.dispatchMs))}
                </span>

                {activeInspectTrip.hasDriverContact && (
                  <>
                    <span aria-hidden="true">·</span>
                    {contactCache[activeInspectTrip.id] !== undefined ? (
                      <span className="font-mono text-white font-semibold">
                        {contactCache[activeInspectTrip.id]}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void onRevealContact(activeInspectTrip.id)}
                        className="text-sky-300 hover:text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Phone className="w-3 h-3" />
                        <span>Driver phone</span>
                      </button>
                    )}
                  </>
                )}
              </div>

              {/* Direct Live Actions from Corridor Inspector */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {activeInspectTrip.status === 'IN_TRANSIT' && (
                  <>
                    <select
                      value={assignPumpId}
                      onChange={(e) => setAssignPumpId(e.target.value)}
                      aria-label="Select arrival unloading pump"
                      className="min-h-[34px] px-2.5 py-1 text-xs font-mono font-semibold bg-[#071936] border border-white/25 rounded-md text-white focus:outline-none focus:border-sky-300"
                    >
                      {UNLOADING_ZONES.map((z) => (
                        <optgroup key={z.id} label={`${z.id} ZONE (${z.pumpRange})`}>
                          {getPumpsByZone(z.id).map((pump) => (
                            <option key={pump.id} value={pump.id}>
                              {pump.name} · {pump.zone}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busyTripId === activeInspectTrip.id}
                      onClick={() =>
                        void onAcknowledgeArrival(
                          activeInspectTrip,
                          UNLOADING_POINTS[0]?.id || 'UP-01',
                          assignPumpId,
                        )
                      }
                      className="min-h-[34px] px-3 py-1 text-xs font-semibold text-white bg-[#0b74b0] hover:bg-[#0e88cc] rounded-md inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      <span>
                        {busyTripId === activeInspectTrip.id ? 'Updating...' : 'Ack Arrival'}
                      </span>
                    </button>
                  </>
                )}

                {activeInspectTrip.status === 'ARRIVED' && (
                  <>
                    <select
                      value={activeInspectTrip.pumpId || ''}
                      disabled={busyTripId === activeInspectTrip.id}
                      onChange={(e) => {
                        if (e.target.value) {
                          void onUpdateTripPump(activeInspectTrip, e.target.value);
                        }
                      }}
                      aria-label="Change active unloading pump"
                      className="min-h-[34px] px-2.5 py-1 text-xs font-mono font-semibold bg-[#071936] border border-white/25 rounded-md text-white focus:outline-none focus:border-purple-300"
                    >
                      {!activeInspectTrip.pumpId && <option value="">Select Pump...</option>}
                      {UNLOADING_ZONES.map((z) => (
                        <optgroup key={z.id} label={`${z.id} ZONE`}>
                          {getPumpsByZone(z.id).map((pump) => (
                            <option key={pump.id} value={pump.id}>
                              {pump.name} · {pump.zone}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busyTripId === activeInspectTrip.id}
                      onClick={() => void onCompleteUnloading(activeInspectTrip)}
                      className="min-h-[34px] px-3 py-1 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-md inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        {busyTripId === activeInspectTrip.id
                          ? 'Closing...'
                          : 'Unloading Completed'}
                      </span>
                    </button>
                  </>
                )}



                {selectedTripId && (
                  <button
                    type="button"
                    onClick={() => setSelectedTripId(null)}
                    aria-label="Close inspector"
                    className="min-h-[34px] w-[34px] flex items-center justify-center text-blue-200/75 hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-blue-100/75">
              <div>
                {inTransitTrips.length > 0 || arrivedTrips.length > 0
                  ? `${inTransitTrips.length} in transit · ${arrivedTrips.length} unloading across SOUTH / EAST / NORTH · Click any mixer truck or zone to inspect.`
                  : 'Continuous concrete corridor standing by · Dispatch a transit mixer from any RMX plant to watch live progression into the monolith.'}
              </div>
              <div className="font-mono text-[11px] text-blue-200/60 tabular-nums shrink-0">
                {completedM3.toFixed(1)} / {targetVolumeM3.toLocaleString()} m³ poured
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
