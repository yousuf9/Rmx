import { useState } from 'react';
import { motion } from 'motion/react';
import { AlertTriangle, Truck } from 'lucide-react';
import { formatDuration, RMX_PLANTS, UNLOADING_POINTS } from '../constants/stations';
import type { TripRecord } from '../types/domain';

type EnrichedTrip = TripRecord & {
  transitMs: number;
  unloadingMs: number;
  isOverdue: boolean;
  isWarning: boolean;
  overdueByMin: number;
  slaRatio: number;
};

interface LiveTransitFlowGraphicProps {
  trips: EnrichedTrip[];
  onSelectPlant: (plantId: string) => void;
  onSelectPoint: (pointId: string) => void;
}

export function LiveTransitFlowGraphic({
  trips,
  onSelectPlant,
  onSelectPoint,
}: LiveTransitFlowGraphicProps) {
  const [hoveredTripId, setHoveredTripId] = useState<string | null>(null);

  const inTransitTrips = trips.filter((t) => t.status === 'IN_TRANSIT');
  const arrivedTrips = trips.filter((t) => t.status === 'ARRIVED');

  // Map plant index (0..9) -> Y coordinate in 380px high viewBox
  const plantY = (idx: number) => 28 + idx * 36;
  // Map unloading point index (0..4) -> Y coordinate
  const pointY = (idx: number) => 56 + idx * 67;

  const plantTransitCounts = RMX_PLANTS.map(
    (p) => inTransitTrips.filter((t) => t.plantId === p.id).length,
  );
  const pointUnloadingCounts = UNLOADING_POINTS.map(
    (u) => arrivedTrips.filter((t) => t.unloadingPointId === u.id).length,
  );

  const hoveredTrip =
    hoveredTripId ? trips.find((t) => t.id === hoveredTripId) ?? null : null;

  return (
    <section className="bg-white border border-[#dce4f0] rounded-lg overflow-hidden">
      <div className="px-5 py-4 border-b border-[#dce4f0] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-[#071936]">
            Live Concrete Supply Corridor · 10 RMX Plants → 5 Unloading Points
          </h2>
          <p className="text-xs text-slate-500">
            Real-time non-GPS transit progression positioned by elapsed dispatch time
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] font-medium text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-1 rounded-full bg-[#0b74b0]" aria-hidden="true" />
            <span>Nominal Transit</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-1 rounded-full bg-amber-500" aria-hidden="true" />
            <span>Watch SLA</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-1 rounded-full bg-[#bd3861]" aria-hidden="true" />
            <span>Overdue</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-1 rounded-full bg-[#75479c]" aria-hidden="true" />
            <span>Unloading Bay</span>
          </span>
        </div>
      </div>

      <div className="relative bg-gradient-to-b from-[#071936] to-[#0c2348] px-3 sm:px-5 py-5 overflow-x-auto">
        <div className="min-w-[760px]">
          <svg
            viewBox="0 0 1000 385"
            className="w-full h-auto block select-none"
            role="img"
            aria-label="Live transit flow from 10 RMX batching plants to 5 unloading points"
          >
            <defs>
              <linearGradient id="adaniCorridorGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#0b74b0" stopOpacity="0.9" />
                <stop offset="52%" stopColor="#75479c" stopOpacity="0.9" />
                <stop offset="100%" stopColor="#bd3861" stopOpacity="0.9" />
              </linearGradient>
              <linearGradient id="corridorIdleGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#1e3a6d" stopOpacity="0.35" />
                <stop offset="50%" stopColor="#2c4476" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#3c3468" stopOpacity="0.35" />
              </linearGradient>
              <filter id="nodeGlow" x="-40%" y="-40%" width="180%" height="180%">
                <feGaussianBlur stdDeviation="3.2" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Subtle architectural distance grid lines */}
            {[290, 440, 590, 725].map((xPos, i) => (
              <g key={xPos}>
                <line
                  x1={xPos}
                  y1={14}
                  x2={xPos}
                  y2={364}
                  stroke="#1c3561"
                  strokeWidth="1"
                  strokeDasharray="3 5"
                />
                <text
                  x={xPos}
                  y={378}
                  textAnchor="middle"
                  fill="#6482b0"
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {['25% SLA', '50% SLA', '75% SLA', 'SITE GATE'][i]}
                </text>
              </g>
            ))}

            {/* Background schematic paths connecting all 10 plants to the 5 unloading bays */}
            {RMX_PLANTS.map((plant, pIdx) => {
              const y1 = plantY(pIdx);
              const targetPointIdx = Math.floor(pIdx / 2);
              const y2 = pointY(targetPointIdx);
              const hasActive = plantTransitCounts[pIdx] > 0;
              return (
                <path
                  key={`bg-${plant.id}`}
                  d={`M 188 ${y1} C 380 ${y1}, 590 ${y2}, 790 ${y2}`}
                  fill="none"
                  stroke={hasActive ? 'url(#adaniCorridorGrad)' : 'url(#corridorIdleGrad)'}
                  strokeWidth={hasActive ? '1.8' : '1'}
                  strokeDasharray={hasActive ? '6 6' : undefined}
                  className={hasActive ? 'animate-flow-dash' : undefined}
                  opacity={hasActive ? 0.7 : 0.65}
                />
              );
            })}

            {/* Left Column: 10 RMX Plants */}
            {RMX_PLANTS.map((plant, idx) => {
              const y = plantY(idx);
              const activeCount = plantTransitCounts[idx];
              return (
                <g
                  key={plant.id}
                  onClick={() => onSelectPlant(plant.id)}
                  className="cursor-pointer"
                >
                  <rect
                    x={12}
                    y={y - 13}
                    width={176}
                    height={26}
                    rx={5}
                    fill={activeCount > 0 ? '#0e2d5c' : '#0b2042'}
                    stroke={activeCount > 0 ? '#0b74b0' : '#1d3763'}
                    strokeWidth={activeCount > 0 ? '1.3' : '1'}
                  />
                  <circle
                    cx={26}
                    cy={y}
                    r={3.5}
                    fill={activeCount > 0 ? '#38bdf8' : '#334e7d'}
                  />
                  <text
                    x={36}
                    y={y + 3.5}
                    fill="#ffffff"
                    fontSize="10.5"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {plant.id}
                  </text>
                  <text
                    x={84}
                    y={y + 3.5}
                    fill="#9db4d8"
                    fontSize="9.5"
                    fontFamily="DM Sans, sans-serif"
                  >
                    {plant.name.slice(0, 14)}
                  </text>
                  {activeCount > 0 && (
                    <text
                      x={178}
                      y={y + 3.5}
                      textAnchor="end"
                      fill="#38bdf8"
                      fontSize="10"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {activeCount}
                    </text>
                  )}
                </g>
              );
            })}

            {/* Right Column: 5 Unloading Points */}
            {UNLOADING_POINTS.map((point, idx) => {
              const y = pointY(idx);
              const bayCount = pointUnloadingCounts[idx];
              const bayM3 = trips
                .filter((t) => t.status === 'COMPLETED' && t.unloadingPointId === point.id)
                .reduce((sum, t) => sum + t.quantityM3, 0);

              return (
                <g
                  key={point.id}
                  onClick={() => onSelectPoint(point.id)}
                  className="cursor-pointer"
                >
                  <rect
                    x={790}
                    y={y - 22}
                    width={198}
                    height={44}
                    rx={6}
                    fill={bayCount > 0 ? '#1b1d4a' : '#0b2042'}
                    stroke={bayCount > 0 ? '#9362bf' : '#1d3763'}
                    strokeWidth={bayCount > 0 ? '1.5' : '1'}
                  />
                  <circle
                    cx={806}
                    cy={y - 6}
                    r={4}
                    fill={bayCount > 0 ? '#c084fc' : '#334e7d'}
                  />
                  <text
                    x={818}
                    y={y - 2}
                    fill="#ffffff"
                    fontSize="11"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {point.id}
                  </text>
                  <text
                    x={860}
                    y={y - 2}
                    fill="#d5e1f5"
                    fontSize="10"
                    fontWeight="600"
                    fontFamily="DM Sans, sans-serif"
                  >
                    {point.name.slice(0, 17)}
                  </text>
                  <text
                    x={818}
                    y={y + 13}
                    fill={bayCount > 0 ? '#d8b4fe' : '#7b96bf'}
                    fontSize="9.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {bayCount > 0 ? `${bayCount} unloading` : 'Bay open'} · {bayM3.toFixed(1)} m³
                  </text>
                </g>
              );
            })}

            {/* Real Live In-Transit Mixers positioned along corridor by actual SLA elapsed % */}
            {inTransitTrips.map((trip, i) => {
              const pIdx = Math.max(
                0,
                RMX_PLANTS.findIndex((p) => p.id === trip.plantId),
              );
              const tIdx = Math.floor(pIdx / 2);
              const startY = plantY(pIdx);
              const endY = pointY(tIdx);

              // Progress along transit corridor: 12% to 92% based on real elapsed SLA ratio
              const progress = Math.min(0.92, Math.max(0.12, trip.slaRatio / 100));
              const x = 205 + progress * 555;
              const smoothT = progress * progress * (3 - 2 * progress);
              // Slight vertical offset if multiple trucks are from same plant
              const jitter = ((i % 3) - 1) * 8;
              const y = startY + (endY - startY) * smoothT + jitter;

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

              return (
                <motion.g
                  key={trip.id}
                  initial={{ opacity: 0, scale: 0.7 }}
                  animate={{ opacity: 1, scale: 1, x, y }}
                  transition={{ type: 'spring', stiffness: 160, damping: 22 }}
                  onMouseEnter={() => setHoveredTripId(trip.id)}
                  onMouseLeave={() => setHoveredTripId((prev) => (prev === trip.id ? null : prev))}
                  onClick={() => setHoveredTripId((prev) => (prev === trip.id ? null : trip.id))}
                  className="cursor-pointer"
                >
                  {trip.isOverdue && (
                    <motion.circle
                      cx={0}
                      cy={0}
                      r={18}
                      fill="none"
                      stroke="#f43f5e"
                      strokeWidth="1.5"
                      initial={{ scale: 0.8, opacity: 0.8 }}
                      animate={{ scale: 1.5, opacity: 0 }}
                      transition={{ duration: 1.8, repeat: Infinity, ease: 'easeOut' }}
                    />
                  )}
                  <rect
                    x={-48}
                    y={-14}
                    width={96}
                    height={28}
                    rx={6}
                    fill={fillColor}
                    stroke={strokeColor}
                    strokeWidth="1.6"
                    filter="url(#nodeGlow)"
                  />
                  <text
                    x={0}
                    y={-1}
                    textAnchor="middle"
                    fill="#ffffff"
                    fontSize="9.5"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {trip.tmNumber.slice(0, 11)}
                  </text>
                  <text
                    x={0}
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

        {/* Selected / Hovered Mixer Detail Footer Strip */}
        <div className="mt-3 pt-3 border-t border-white/10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-blue-100/80">
          {hoveredTrip ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1.5 font-mono font-bold text-white">
                <Truck className="w-3.5 h-3.5 text-[#38bdf8]" />
                {hoveredTrip.tmNumber}
              </span>
              <span className="font-mono text-blue-200">{hoveredTrip.tripCode}</span>
              <span>·</span>
              <span>
                Origin: <strong className="text-white">{hoveredTrip.plantId}</strong>{' '}
                {hoveredTrip.plantName}
              </span>
              <span>·</span>
              <span className="font-mono font-semibold text-white">
                {hoveredTrip.quantityM3.toFixed(1)} m³
              </span>
              <span>·</span>
              <span
                className={`font-mono font-bold inline-flex items-center gap-1 ${
                  hoveredTrip.isOverdue ? 'text-rose-400' : 'text-sky-300'
                }`}
              >
                {hoveredTrip.isOverdue && <AlertTriangle className="w-3.5 h-3.5" />}
                Elapsed {formatDuration(hoveredTrip.transitMs)}
              </span>
            </div>
          ) : (
            <div className="text-blue-200/70">
              {inTransitTrips.length > 0
                ? `${inTransitTrips.length} transit ${inTransitTrips.length === 1 ? 'mixer' : 'mixers'} active in corridor · Hover or click any mixer node for load details.`
                : 'Supply corridor standing by · Dispatch a transit mixer from any RMX plant to watch live progression.'}
            </div>
          )}
          <div className="font-mono text-[11px] text-blue-200/60 tabular-nums shrink-0">
            {arrivedTrips.length} unloading at bays
          </div>
        </div>
      </div>
    </section>
  );
}
