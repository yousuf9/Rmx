import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  CheckCircle2,
  MapPin,
  Phone,
  RotateCcw,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import {
  formatDuration,
  formatShortTime,
  getDefaultBayIndexForPlantIndex,
  RMX_PLANTS,
  UNLOADING_POINTS,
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
  selectedPointFilter: string;
  onSelectPlant: (plantId: string) => void;
  onSelectPoint: (pointId: string) => void;
  onAcknowledgeArrival: (trip: EnrichedControlTrip, pointId: string) => Promise<void>;
  onCompleteUnloading: (trip: EnrichedControlTrip) => Promise<void>;
  onDeleteTrip: (trip: EnrichedControlTrip) => Promise<void>;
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
  selectedPointFilter,
  onSelectPlant,
  onSelectPoint,
  onAcknowledgeArrival,
  onCompleteUnloading,
  onDeleteTrip,
  onRevealContact,
  contactCache,
  busyTripId,
}: LiveTransitFlowGraphicProps) {
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null);
  const [hoveredTripId, setHoveredTripId] = useState<string | null>(null);
  const [assignPointId, setAssignPointId] = useState<string>('UP-01');

  const inTransitTrips = useMemo(
    () =>
      trips
        .filter((t) => t.status === 'IN_TRANSIT')
        .sort((a, b) => Number(b.isOverdue) - Number(a.isOverdue) || b.transitMs - a.transitMs),
    [trips],
  );
  const arrivedTrips = useMemo(() => trips.filter((t) => t.status === 'ARRIVED'), [trips]);

  const plantY = (idx: number) => 30 + idx * 34;
  const pointY = (idx: number) =>
    UNLOADING_POINTS.length === 1 ? 222 : 58 + idx * 80;

  const plantMetrics = useMemo(() => {
    const map = RMX_PLANTS.map((p) => {
      const plantTrips = trips.filter((t) => t.plantId === p.id);
      const transit = plantTrips.filter((t) => t.status === 'IN_TRANSIT');
      const overdue = transit.filter((t) => t.isOverdue).length;
      const vol = plantTrips.reduce((s, t) => s + t.quantityM3, 0);
      return {
        id: p.id,
        transitCount: transit.length,
        overdueCount: overdue,
        totalVol: vol,
      };
    });
    const maxVol = Math.max(1, ...map.map((m) => m.totalVol));
    return map.map((m) => ({ ...m, share: m.totalVol / maxVol }));
  }, [trips]);

  const pointMetrics = useMemo(() => {
    const isSinglePoint = UNLOADING_POINTS.length === 1;
    return UNLOADING_POINTS.map((u) => {
      const bayMixers = isSinglePoint
        ? arrivedTrips
        : arrivedTrips.filter((t) => t.unloadingPointId === u.id);
      const bayM3 = trips
        .filter(
          (t) =>
            t.status === 'COMPLETED' && (isSinglePoint || t.unloadingPointId === u.id),
        )
        .reduce((sum, t) => sum + t.quantityM3, 0);
      const target = isSinglePoint ? targetVolumeM3 : u.targetM3;
      return {
        id: u.id,
        bayMixers,
        bayCount: bayMixers.length,
        bayM3,
        targetM3: target,
        pct: Math.min(1, bayM3 / Math.max(1, target)),
      };
    });
  }, [arrivedTrips, trips, targetVolumeM3]);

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

  const hasFilter = selectedPlantFilter !== 'ALL' || selectedPointFilter !== 'ALL';

  return (
    <section className="bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
      {/* Corridor Header Bar */}
      <div className="px-5 py-4 border-b border-[#dce4f0] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-sm font-bold text-[#071936]">
              Interactive Continuous Concrete Corridor · {RMX_PLANTS.length} RMX Plants →{' '}
              {UNLOADING_POINTS.length === 1
                ? UNLOADING_POINTS[0].name
                : `${UNLOADING_POINTS.length} Pump Bays`}{' '}
              → {targetVolumeM3.toLocaleString()} m³ Monolith
            </h2>
            {hasFilter && (
              <button
                type="button"
                onClick={() => {
                  if (selectedPlantFilter !== 'ALL') onSelectPlant('ALL');
                  if (selectedPointFilter !== 'ALL') onSelectPoint('ALL');
                }}
                className="text-[11px] font-semibold text-[#0b74b0] hover:text-[#071936] inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Clear station filter</span>
              </button>
            )}
          </div>
          <p className="text-xs text-slate-500">
            Click any RMX plant, transit mixer, or {UNLOADING_POINTS.length === 1 ? 'Unloading point' : 'unloading bay'} to isolate routes or confirm
            arrival directly from the corridor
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
            <span>Active Pump Pour</span>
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
            aria-label={`Interactive concrete supply flow from ${RMX_PLANTS.length} RMX batching plants to ${UNLOADING_POINTS.length === 1 ? UNLOADING_POINTS[0].name : `${UNLOADING_POINTS.length} unloading bays`} and continuous pour monolith`}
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
              x="840"
              y="12"
              textAnchor="middle"
              fill="#c4b5fd"
              fontSize="9"
              fontWeight="700"
              fontFamily="JetBrains Mono, monospace"
              letterSpacing="0.06em"
            >
              {UNLOADING_POINTS.length === 1
                ? UNLOADING_POINTS[0].name.toUpperCase()
                : `${UNLOADING_POINTS.length} UNLOADING BAYS`}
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

            {/* Splines: 12 RMX Plants -> 5 Unloading Bays */}
            {RMX_PLANTS.map((plant, pIdx) => {
              const y1 = plantY(pIdx);
              const targetPointIdx = getDefaultBayIndexForPlantIndex(pIdx);
              const targetPoint = UNLOADING_POINTS[targetPointIdx];
              const y2 = pointY(targetPointIdx);
              const pMetric = plantMetrics[pIdx];
              const hasActive = pMetric.transitCount > 0;
              const isFocused =
                (selectedPlantFilter === 'ALL' || selectedPlantFilter === plant.id) &&
                (selectedPointFilter === 'ALL' || selectedPointFilter === targetPoint.id);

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

            {/* Collector Conduits: 5 Unloading Bays -> Continuous Pour Monolith */}
            {UNLOADING_POINTS.map((point, idx) => {
              const y = pointY(idx);
              const pt = pointMetrics[idx];
              const isPouring = pt.bayCount > 0;
              const isDone = pt.bayM3 > 0;
              const targetY =
                UNLOADING_POINTS.length === 1
                  ? 222
                  : Math.max(monolithTop + 24, monolithBottom - pouredFillH * 0.5 - idx * 14);
              return (
                <g key={`collect-${point.id}`}>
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

            {/* Stage 1: 12 RMX Plants */}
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
                    x={70}
                    y={y + 3.5}
                    fill="#9db4d8"
                    fontSize="9"
                    fontFamily="DM Sans, sans-serif"
                  >
                    {plant.name.slice(0, 17)}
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

            {/* Stage 3: Unloading Point */}
            {UNLOADING_POINTS.map((point, idx) => {
              const y = pointY(idx);
              const pt = pointMetrics[idx];
              const isSingle = UNLOADING_POINTS.length === 1;
              const selected = !isSingle && selectedPointFilter === point.id;
              const dimmed = !isSingle && selectedPointFilter !== 'ALL' && !selected;
              const nodeH = isSingle ? 88 : 54;
              const nodeTop = y - nodeH / 2;
              const barW = Math.round(pt.pct * 176);

              return (
                <g key={point.id} opacity={dimmed ? 0.35 : 1}>
                  <g
                    onClick={() => {
                      if (!isSingle) onSelectPoint(point.id);
                    }}
                    className={isSingle ? '' : 'cursor-pointer'}
                  >
                    <rect
                      x={736}
                      y={nodeTop}
                      width={200}
                      height={nodeH}
                      rx={isSingle ? 8 : 6}
                      fill={selected ? '#261e54' : pt.bayCount > 0 ? '#1c1845' : '#091c3b'}
                      stroke={selected ? '#c084fc' : pt.bayCount > 0 ? '#9362bf' : '#1a3461'}
                      strokeWidth={selected || pt.bayCount > 0 || isSingle ? '1.6' : '1'}
                    />

                    {/* Boom Pump Nozzle / Discharge Stream when Unloading */}
                    {pt.bayCount > 0 ? (
                      <g>
                        <circle cx={754} cy={isSingle ? y - 16 : y - 9} r={isSingle ? 5.5 : 4.5} fill="#c084fc" />
                        <line
                          x1={754}
                          y1={isSingle ? y - 10 : y - 4}
                          x2={754}
                          y2={isSingle ? y + 18 : y + 11}
                          stroke="#e879f9"
                          strokeWidth="2.5"
                          strokeDasharray="3 3"
                          className="animate-concrete-stream"
                        />
                      </g>
                    ) : (
                      <circle cx={754} cy={isSingle ? y - 14 : y - 9} r={isSingle ? 5 : 4} fill="#314c7a" />
                    )}

                    {isSingle ? (
                      <>
                        <text
                          x={768}
                          y={y - 12}
                          fill="#ffffff"
                          fontSize="13.5"
                          fontWeight="700"
                          fontFamily="DM Sans, sans-serif"
                        >
                          {point.name}
                        </text>
                        <text
                          x={768}
                          y={y + 6}
                          fill="#9db4d8"
                          fontSize="9.5"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {point.id} · {pt.bayCount > 0 ? `${pt.bayCount} unloading now` : 'Open & ready'}
                        </text>
                        <text
                          x={768}
                          y={y + 22}
                          fill={pt.bayCount > 0 ? '#e9d5ff' : '#bae6fd'}
                          fontSize="10"
                          fontWeight="600"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {pt.bayM3.toFixed(1)} / {pt.targetM3.toLocaleString()} m³
                        </text>
                      </>
                    ) : (
                      <>
                        <text
                          x={764}
                          y={y - 6}
                          fill="#ffffff"
                          fontSize="11"
                          fontWeight="700"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {point.id}
                        </text>
                        <text
                          x={807}
                          y={y - 6}
                          fill="#dce6f7"
                          fontSize="10"
                          fontWeight="600"
                          fontFamily="DM Sans, sans-serif"
                        >
                          {point.name.slice(0, 17)}
                        </text>

                        <text
                          x={764}
                          y={y + 9}
                          fill={pt.bayCount > 0 ? '#e9d5ff' : '#7b96bf'}
                          fontSize="9.5"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {pt.bayCount > 0
                            ? `${pt.bayCount} pouring · ${pt.bayM3.toFixed(1)} m³`
                            : `Open · ${pt.bayM3.toFixed(1)} / ${pt.targetM3} m³`}
                        </text>
                      </>
                    )}

                    {/* Bay Concrete Progress Hairline */}
                    <rect
                      x={748}
                      y={nodeTop + nodeH - 11}
                      width={176}
                      height={isSingle ? 4.5 : 3.5}
                      rx={2}
                      fill="#10254a"
                    />
                    {barW > 0 && (
                      <rect
                        x={748}
                        y={nodeTop + nodeH - 11}
                        width={Math.max(4, barW)}
                        height={isSingle ? 4.5 : 3.5}
                        rx={2}
                        fill="url(#adaniCorridorGrad)"
                      />
                    )}
                  </g>

                  {/* Clickable Arrived Mixer Badges Right on the Node */}
                  {pt.bayMixers.slice(0, isSingle ? 6 : 2).map((arrTrip, mIdx) => {
                    const isActiveInspect = activeInspectTrip?.id === arrTrip.id;
                    const col = mIdx % 3;
                    const row = Math.floor(mIdx / 3);
                    const bx = isSingle ? 746 + col * 61 : 870 - mIdx * 56;
                    const by = isSingle ? nodeTop - 22 - row * 19 : y - 35;
                    const bw = isSingle ? 58 : 54;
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
                          width={bw}
                          height={15}
                          rx={3}
                          fill={isActiveInspect ? '#9333ea' : '#3b1c69'}
                          stroke={isActiveInspect ? '#ffffff' : '#c084fc'}
                          strokeWidth="1"
                        />
                        <text
                          x={bx + bw / 2}
                          y={by + 10}
                          textAnchor="middle"
                          fill="#ffffff"
                          fontSize="8"
                          fontWeight="700"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {arrTrip.tmNumber.slice(-7)}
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
                m³ PLACED
              </text>
            </g>

            {/* Stage 2: Live Moving Transit Mixer Trucks Positioned on Bezier Corridors */}
            {inTransitTrips.map((trip, i) => {
              const pIdx = Math.max(
                0,
                RMX_PLANTS.findIndex((p) => p.id === trip.plantId),
              );
              const tIdx = getDefaultBayIndexForPlantIndex(pIdx);
              const startY = plantY(pIdx);
              const endY = pointY(tIdx);

              // Progress along the Bezier corridor based on SLA elapsed %
              const progress = Math.min(0.92, Math.max(0.08, trip.slaRatio / 100));
              const [bx, by] = cubicPoint(
                progress,
                [232, startY],
                [380, startY],
                [555, endY],
                [712, endY],
              );
              const jitter = ((i % 3) - 1) * 10;
              const x = bx;
              const y = by + jitter;

              const strokeColor = trip.isOverdue
                ? '#f43f5e'
                : trip.isWarning
                  ? '#f59e0b'
                  : '#38bdf8';
              const fillColor = trip.isOverdue
                ? '#4c0519'
                : trip.isWarning
                  ? '#451a03'
                  : '#0c2d5c';
              const isSelected = activeInspectTrip?.id === trip.id;

              const matchesFilter =
                (selectedPlantFilter === 'ALL' || selectedPlantFilter === trip.plantId) &&
                (selectedPointFilter === 'ALL' ||
                  UNLOADING_POINTS[tIdx]?.id === selectedPointFilter);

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
                    setAssignPointId(UNLOADING_POINTS[tIdx]?.id || 'UP-01');
                  }}
                  className="cursor-pointer"
                >
                  {trip.isOverdue && (
                    <motion.circle
                      cx={0}
                      cy={0}
                      r={22}
                      fill="none"
                      stroke="#f43f5e"
                      strokeWidth="1.5"
                      initial={{ scale: 0.8, opacity: 0.85 }}
                      animate={{ scale: 1.55, opacity: 0 }}
                      transition={{ duration: 1.8, repeat: Infinity, ease: 'easeOut' }}
                    />
                  )}
                  <rect
                    x={-54}
                    y={-16}
                    width={108}
                    height={32}
                    rx={6}
                    fill={fillColor}
                    stroke={isSelected ? '#ffffff' : strokeColor}
                    strokeWidth={isSelected ? '2.2' : '1.5'}
                    filter="url(#nodeGlow)"
                  />

                  {/* Miniature Concrete Mixer Drum Silhouette */}
                  <g transform="translate(-46, -9)" className="animate-drum-spin">
                    <path
                      d="M1 7 L6 2 L14 2 L16 8 L3 10 Z"
                      fill={strokeColor}
                      fillOpacity="0.9"
                    />
                    <rect x="16" y="4" width="5" height="6" rx="1" fill="#ffffff" fillOpacity="0.85" />
                    <circle cx="5" cy="11.5" r="1.7" fill="#ffffff" />
                    <circle cx="17" cy="11.5" r="1.7" fill="#ffffff" />
                  </g>

                  <text
                    x={11}
                    y={-2}
                    textAnchor="middle"
                    fill="#ffffff"
                    fontSize="9.5"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {trip.tmNumber.slice(0, 11)}
                  </text>
                  <text
                    x={11}
                    y={10}
                    textAnchor="middle"
                    fill={strokeColor}
                    fontSize="8.5"
                    fontWeight="600"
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
                  {activeInspectTrip.unloadingPointId
                    ? ` → ${activeInspectTrip.unloadingPointId}`
                    : ''}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono font-bold text-white tabular-nums">
                  {activeInspectTrip.quantityM3.toFixed(1)} m³
                </span>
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
                    ? `At bay ${formatDuration(activeInspectTrip.unloadingMs)}`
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
                    {UNLOADING_POINTS.length > 1 && (
                      <select
                        value={assignPointId}
                        onChange={(e) => setAssignPointId(e.target.value)}
                        aria-label="Select arrival unloading point"
                        className="min-h-[34px] px-2.5 py-1 text-xs font-medium bg-[#071936] border border-white/25 rounded-md text-white focus:outline-none focus:border-sky-300"
                      >
                        {UNLOADING_POINTS.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.id} · {u.name}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      disabled={busyTripId === activeInspectTrip.id}
                      onClick={() =>
                        void onAcknowledgeArrival(
                          activeInspectTrip,
                          UNLOADING_POINTS.length === 1 ? UNLOADING_POINTS[0].id : assignPointId,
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
                )}

                <button
                  type="button"
                  disabled={busyTripId === activeInspectTrip.id}
                  onClick={async () => {
                    await onDeleteTrip(activeInspectTrip);
                    setSelectedTripId(null);
                  }}
                  className="min-h-[34px] px-2.5 py-1 text-xs font-semibold text-rose-200 bg-rose-950/60 border border-rose-400/35 hover:bg-rose-900 rounded-md inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>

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
                  ? `${inTransitTrips.length} in transit · ${arrivedTrips.length} at ${UNLOADING_POINTS[0]?.name ?? 'Unloading point'} · Click any mixer truck to inspect, confirm arrival, or complete unloading.`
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
