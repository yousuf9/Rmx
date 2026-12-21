import { useMemo, useState } from 'react';
import {
  BarChart3,
  Clock,
  Download,
  Factory,
  Gauge,
  Thermometer,
  TrendingUp,
  Truck,
} from 'lucide-react';
import {
  formatDuration,
  RMX_PLANTS,
  UNLOADING_ZONES,
} from '../constants/stations';
import type { ProjectConfig, TripRecord } from '../types/domain';

interface ControlTowerAnalysisProps {
  trips: TripRecord[];
  config: ProjectConfig;
  onSelectPlantInOverview?: (plantId: string) => void;
}

type MetricMode = 'volume' | 'trips';
type ChartMode = 'total' | 'stacked';

interface HourBucket {
  key: string;
  startMs: number;
  shortLabel: string;
  fullLabel: string;
  dayChanged: boolean;
  dayLabel: string;
  totalTrips: number;
  totalM3: number;
  completedM3: number;
  activeM3: number;
  cumulativeM3: number;
  cumulativeTrips: number;
  byPlant: Record<string, { trips: number; m3: number }>;
  topPlantId: string | null;
  topPlantM3: number;
}

interface PlantAnalysisRow {
  id: string;
  name: string;
  totalTrips: number;
  totalM3: number;
  completedM3: number;
  inTransitCount: number;
  arrivedCount: number;
  completedCount: number;
  sharePct: number;
  avgLoadM3: number;
  avgTransitMs: number | null;
  slaMeasuredCount: number;
  slaWithinCount: number;
  slaPct: number | null;
  peakHourLabel: string;
  peakHourM3: number;
  hourly: Record<string, { trips: number; m3: number }>;
}

const PLANT_SERIES_COLORS = [
  '#0b74b0',
  '#75479c',
  '#bd3861',
  '#0e7490',
  '#2563eb',
  '#0f766e',
  '#c2410c',
  '#6d28d9',
  '#0369a1',
  '#b45309',
  '#334155',
] as const;

function parseIsoMs(iso: string | null): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

function getLocalHourStartMs(ms: number): number {
  const d = new Date(ms);
  d.setMinutes(0, 0, 0);
  return d.getTime();
}

function formatHourKey(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const h = String(d.getHours()).padStart(2, '0');
  return `${y}-${m}-${day}-${h}`;
}

function formatHourRange(ms: number): string {
  const start = new Date(ms);
  const end = new Date(ms + 3_600_000);
  const hh = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:00`;
  return `${hh(start)} – ${hh(end)}`;
}

function formatDayShort(ms: number): string {
  return new Date(ms).toLocaleDateString([], { day: '2-digit', month: 'short' });
}

function formatShortMinutes(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  const totalMin = Math.round(ms / 60_000);
  if (totalMin < 60) return `${totalMin}m`;
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return `${hrs}h ${String(mins).padStart(2, '0')}m`;
}

export function ControlTowerAnalysis({
  trips,
  config,
  onSelectPlantInOverview,
}: ControlTowerAnalysisProps) {
  const [metricMode, setMetricMode] = useState<MetricMode>('volume');
  const [chartMode, setChartMode] = useState<ChartMode>('total');
  const [plantScope, setPlantScope] = useState<string>('ALL');
  const [hoveredHourKey, setHoveredHourKey] = useState<string | null>(null);
  const [selectedHourKey, setSelectedHourKey] = useState<string | null>(null);

  const overdueMs = config.overdueMinutes * 60_000;

  const plantColorMap = useMemo(() => {
    const map = new Map<string, string>();
    RMX_PLANTS.forEach((p, idx) => {
      map.set(p.id, PLANT_SERIES_COLORS[idx % PLANT_SERIES_COLORS.length]);
    });
    return map;
  }, []);

  const analysis = useMemo(() => {
    if (trips.length === 0) {
      return null;
    }

    const scopedTrips =
      plantScope === 'ALL' ? trips : trips.filter((t) => t.plantId === plantScope);

    // Build continuous hourly timeline across ALL trips so matrix and chart stay aligned
    let minHourMs = Infinity;
    let maxHourMs = -Infinity;

    for (const t of trips) {
      const dispMs = parseIsoMs(t.dispatchedAt);
      if (dispMs === null) continue;
      const hourStart = getLocalHourStartMs(dispMs);
      if (hourStart < minHourMs) minHourMs = hourStart;
      if (hourStart > maxHourMs) maxHourMs = hourStart;
    }

    if (!Number.isFinite(minHourMs) || !Number.isFinite(maxHourMs)) {
      return null;
    }

    // Cap contiguous fill to 72 hours to avoid runaway columns if historical dates are far apart
    const spanHours = Math.round((maxHourMs - minHourMs) / 3_600_000) + 1;
    const hourStarts: number[] = [];
    if (spanHours <= 72) {
      for (let ms = minHourMs; ms <= maxHourMs; ms += 3_600_000) {
        hourStarts.push(ms);
      }
    } else {
      const unique = new Set<number>();
      for (const t of trips) {
        const dispMs = parseIsoMs(t.dispatchedAt);
        if (dispMs !== null) unique.add(getLocalHourStartMs(dispMs));
      }
      hourStarts.push(...Array.from(unique).sort((a, b) => a - b));
    }

    const isMultiDay = formatDayShort(hourStarts[0]) !== formatDayShort(hourStarts[hourStarts.length - 1]);

    // Populate hourly buckets for the scoped chart
    const bucketMap = new Map<string, HourBucket>();
    let prevDay = '';
    for (const ms of hourStarts) {
      const key = formatHourKey(ms);
      const dayLabel = formatDayShort(ms);
      const hourStr = String(new Date(ms).getHours()).padStart(2, '0');
      bucketMap.set(key, {
        key,
        startMs: ms,
        shortLabel: `${hourStr}h`,
        fullLabel: isMultiDay ? `${dayLabel}, ${formatHourRange(ms)}` : formatHourRange(ms),
        dayChanged: prevDay !== '' && dayLabel !== prevDay,
        dayLabel,
        totalTrips: 0,
        totalM3: 0,
        completedM3: 0,
        activeM3: 0,
        cumulativeM3: 0,
        cumulativeTrips: 0,
        byPlant: {},
        topPlantId: null,
        topPlantM3: 0,
      });
      prevDay = dayLabel;
    }

    // Build all-plant matrix data
    const plantMap = new Map<
      string,
      {
        totalTrips: number;
        totalM3: number;
        completedM3: number;
        inTransitCount: number;
        arrivedCount: number;
        completedCount: number;
        transitSamples: number[];
        slaWithinCount: number;
        hourly: Record<string, { trips: number; m3: number }>;
      }
    >();

    for (const plant of RMX_PLANTS) {
      plantMap.set(plant.id, {
        totalTrips: 0,
        totalM3: 0,
        completedM3: 0,
        inTransitCount: 0,
        arrivedCount: 0,
        completedCount: 0,
        transitSamples: [],
        slaWithinCount: 0,
        hourly: {},
      });
    }

    let totalAllM3 = 0;
    let totalAllTrips = 0;

    for (const t of trips) {
      totalAllM3 += t.quantityM3;
      totalAllTrips += 1;

      const dispMs = parseIsoMs(t.dispatchedAt);
      const arrMs = parseIsoMs(t.arrivedAt);
      const pEntry = plantMap.get(t.plantId);

      if (pEntry) {
        pEntry.totalTrips += 1;
        pEntry.totalM3 += t.quantityM3;
        if (t.status === 'IN_TRANSIT') pEntry.inTransitCount += 1;
        else if (t.status === 'ARRIVED') pEntry.arrivedCount += 1;
        else if (t.status === 'COMPLETED') {
          pEntry.completedCount += 1;
          pEntry.completedM3 += t.quantityM3;
        }

        if (dispMs !== null && arrMs !== null && arrMs >= dispMs) {
          const transitMs = arrMs - dispMs;
          pEntry.transitSamples.push(transitMs);
          if (transitMs <= overdueMs) pEntry.slaWithinCount += 1;
        }

        if (dispMs !== null) {
          const hKey = formatHourKey(getLocalHourStartMs(dispMs));
          const cell = pEntry.hourly[hKey] ?? { trips: 0, m3: 0 };
          cell.trips += 1;
          cell.m3 += t.quantityM3;
          pEntry.hourly[hKey] = cell;
        }
      }
    }

    // Aggregate scoped trips into hourly chart buckets
    const scopedTransitSamples: number[] = [];
    const scopedUnloadSamples: number[] = [];
    let scopedSlaWithin = 0;
    let scopedTotalM3 = 0;
    let scopedCompletedM3 = 0;
    let scopedTempSum = 0;
    let scopedTempCount = 0;
    let scopedTempMin = Infinity;
    let scopedTempMax = -Infinity;
    const tmUsage = new Map<string, { tmNumber: string; trips: number; m3: number }>();

    for (const t of scopedTrips) {
      scopedTotalM3 += t.quantityM3;
      if (t.status === 'COMPLETED') scopedCompletedM3 += t.quantityM3;

      const dispMs = parseIsoMs(t.dispatchedAt);
      const arrMs = parseIsoMs(t.arrivedAt);
      const compMs = parseIsoMs(t.completedAt);

      if (dispMs !== null) {
        const hKey = formatHourKey(getLocalHourStartMs(dispMs));
        const b = bucketMap.get(hKey);
        if (b) {
          b.totalTrips += 1;
          b.totalM3 += t.quantityM3;
          if (t.status === 'COMPLETED') b.completedM3 += t.quantityM3;
          else b.activeM3 += t.quantityM3;

          const pb = b.byPlant[t.plantId] ?? { trips: 0, m3: 0 };
          pb.trips += 1;
          pb.m3 += t.quantityM3;
          b.byPlant[t.plantId] = pb;
        }
      }

      if (dispMs !== null && arrMs !== null && arrMs >= dispMs) {
        const transitMs = arrMs - dispMs;
        scopedTransitSamples.push(transitMs);
        if (transitMs <= overdueMs) scopedSlaWithin += 1;
      }

      if (arrMs !== null && compMs !== null && compMs >= arrMs) {
        scopedUnloadSamples.push(compMs - arrMs);
      }

      if (t.temperatureC !== null && Number.isFinite(t.temperatureC)) {
        scopedTempSum += t.temperatureC;
        scopedTempCount += 1;
        if (t.temperatureC < scopedTempMin) scopedTempMin = t.temperatureC;
        if (t.temperatureC > scopedTempMax) scopedTempMax = t.temperatureC;
      }

      const tmKey = t.tmId || t.tmNumber;
      const tmStat = tmUsage.get(tmKey) ?? { tmNumber: t.tmNumber, trips: 0, m3: 0 };
      tmStat.trips += 1;
      tmStat.m3 += t.quantityM3;
      tmUsage.set(tmKey, tmStat);
    }

    let runningM3 = 0;
    let runningTrips = 0;
    const buckets: HourBucket[] = [];
    for (const b of bucketMap.values()) {
      runningM3 += b.totalM3;
      runningTrips += b.totalTrips;
      b.cumulativeM3 = runningM3;
      b.cumulativeTrips = runningTrips;

      let bestId: string | null = null;
      let bestM3 = 0;
      for (const [pId, val] of Object.entries(b.byPlant)) {
        if (val.m3 > bestM3) {
          bestM3 = val.m3;
          bestId = pId;
        }
      }
      b.topPlantId = bestId;
      b.topPlantM3 = bestM3;
      buckets.push(b);
    }

    let peakBucket: HourBucket | null = null;
    let maxHourlyM3 = 0;
    let maxHourlyTrips = 0;
    let maxCellM3 = 0;
    let maxCellTrips = 0;

    for (const b of buckets) {
      if (b.totalM3 > maxHourlyM3) maxHourlyM3 = b.totalM3;
      if (b.totalTrips > maxHourlyTrips) maxHourlyTrips = b.totalTrips;
      if (!peakBucket || (metricMode === 'volume' ? b.totalM3 > peakBucket.totalM3 : b.totalTrips > peakBucket.totalTrips)) {
        peakBucket = b;
      }
    }

    const plantRows: PlantAnalysisRow[] = RMX_PLANTS.map((plant) => {
      const p = plantMap.get(plant.id)!;
      let peakHourLabel = '—';
      let peakHourM3 = 0;
      for (const b of buckets) {
        const cell = p.hourly[b.key];
        if (cell) {
          if (cell.m3 > maxCellM3) maxCellM3 = cell.m3;
          if (cell.trips > maxCellTrips) maxCellTrips = cell.trips;
          if (cell.m3 > peakHourM3) {
            peakHourM3 = cell.m3;
            peakHourLabel = b.shortLabel;
          }
        }
      }
      const avgTransitMs =
        p.transitSamples.length > 0
          ? p.transitSamples.reduce((acc, v) => acc + v, 0) / p.transitSamples.length
          : null;
      const slaMeasuredCount = p.transitSamples.length;
      return {
        id: plant.id,
        name: plant.name,
        totalTrips: p.totalTrips,
        totalM3: p.totalM3,
        completedM3: p.completedM3,
        inTransitCount: p.inTransitCount,
        arrivedCount: p.arrivedCount,
        completedCount: p.completedCount,
        sharePct: totalAllM3 > 0 ? (p.totalM3 / totalAllM3) * 100 : 0,
        avgLoadM3: p.totalTrips > 0 ? p.totalM3 / p.totalTrips : 0,
        avgTransitMs,
        slaMeasuredCount,
        slaWithinCount: p.slaWithinCount,
        slaPct: slaMeasuredCount > 0 ? (p.slaWithinCount / slaMeasuredCount) * 100 : null,
        peakHourLabel,
        peakHourM3,
        hourly: p.hourly,
      };
    });

    const activePlants = plantRows.filter((r) => r.totalTrips > 0);
    const topPlant = [...plantRows].sort((a, b) => b.totalM3 - a.totalM3)[0] ?? null;

    // Zone summary over scoped trips
    const zoneAnalysis = UNLOADING_ZONES.map((z) => {
      const zTrips = scopedTrips.filter((t) => t.zone === z.id);
      let completedM3 = 0;
      let pendingM3 = 0;
      let completedCount = 0;
      let pendingCount = 0;
      const unloadDurs: number[] = [];
      const pumpTotals = new Map<string, number>();

      for (const t of zTrips) {
        if (t.status === 'COMPLETED') {
          completedM3 += t.quantityM3;
          completedCount += 1;
          if (t.pumpName) {
            pumpTotals.set(t.pumpName, (pumpTotals.get(t.pumpName) ?? 0) + t.quantityM3);
          }
          const arr = parseIsoMs(t.arrivedAt);
          const comp = parseIsoMs(t.completedAt);
          if (arr !== null && comp !== null && comp >= arr) {
            unloadDurs.push(comp - arr);
          }
        } else if (t.status === 'ARRIVED') {
          pendingM3 += t.quantityM3;
          pendingCount += 1;
        }
      }

      let topPumpName: string | null = null;
      let topPumpM3 = 0;
      for (const [name, vol] of pumpTotals.entries()) {
        if (vol > topPumpM3) {
          topPumpM3 = vol;
          topPumpName = name;
        }
      }

      return {
        id: z.id,
        pumpRange: z.pumpRange,
        completedM3,
        pendingM3,
        completedCount,
        pendingCount,
        avgUnloadMs:
          unloadDurs.length > 0
            ? unloadDurs.reduce((a, b) => a + b, 0) / unloadDurs.length
            : null,
        topPumpName,
        topPumpM3,
      };
    });

    const hoursSpan = Math.max(1, buckets.length);
    const avgHourlyM3 = scopedTotalM3 / hoursSpan;
    const avgHourlyTrips = scopedTrips.length / hoursSpan;
    const remainingM3 = Math.max(0, config.targetVolumeM3 - scopedCompletedM3);
    const etaHours =
      plantScope === 'ALL' && avgHourlyM3 > 0.1 && remainingM3 > 0
        ? remainingM3 / avgHourlyM3
        : null;

    const avgTransitMs =
      scopedTransitSamples.length > 0
        ? scopedTransitSamples.reduce((a, b) => a + b, 0) / scopedTransitSamples.length
        : null;
    const minTransitMs =
      scopedTransitSamples.length > 0 ? Math.min(...scopedTransitSamples) : null;
    const maxTransitMs =
      scopedTransitSamples.length > 0 ? Math.max(...scopedTransitSamples) : null;
    const avgUnloadMs =
      scopedUnloadSamples.length > 0
        ? scopedUnloadSamples.reduce((a, b) => a + b, 0) / scopedUnloadSamples.length
        : null;

    const slaPct =
      scopedTransitSamples.length > 0
        ? (scopedSlaWithin / scopedTransitSamples.length) * 100
        : null;

    const topMixers = Array.from(tmUsage.values())
      .sort((a, b) => b.trips - a.trips || b.m3 - a.m3)
      .slice(0, 4);

    // Count live currently overdue in-transit trips
    const nowMs = Date.now();
    const currentlyOverdue = scopedTrips.filter((t) => {
      if (t.status !== 'IN_TRANSIT') return false;
      const dispMs = parseIsoMs(t.dispatchedAt);
      return dispMs !== null && nowMs - dispMs >= overdueMs;
    }).length;

    return {
      buckets,
      isMultiDay,
      plantRows,
      activePlants,
      topPlant,
      peakBucket,
      maxHourlyM3,
      maxHourlyTrips,
      maxCellM3,
      maxCellTrips,
      totalAllM3,
      totalAllTrips,
      scopedTotalM3,
      scopedTotalTrips: scopedTrips.length,
      avgHourlyM3,
      avgHourlyTrips,
      avgLoadM3: scopedTrips.length > 0 ? scopedTotalM3 / scopedTrips.length : 0,
      etaHours,
      avgTransitMs,
      minTransitMs,
      maxTransitMs,
      avgUnloadMs,
      transitSampleCount: scopedTransitSamples.length,
      slaWithinCount: scopedSlaWithin,
      slaPct,
      currentlyOverdue,
      uniqueMixersCount: tmUsage.size,
      topMixers,
      zoneAnalysis,
      avgTempC: scopedTempCount > 0 ? scopedTempSum / scopedTempCount : null,
      minTempC: scopedTempCount > 0 ? scopedTempMin : null,
      maxTempC: scopedTempCount > 0 ? scopedTempMax : null,
      tempSampleCount: scopedTempCount,
    };
  }, [trips, plantScope, metricMode, config.targetVolumeM3, overdueMs]);

  const handleExportAnalysisCsv = () => {
    if (!analysis) return;
    const header = [
      'Plant Code',
      'Plant Name',
      ...analysis.buckets.map((b) =>
        analysis.isMultiDay ? `${b.dayLabel} ${b.shortLabel} (${metricMode})` : `${b.shortLabel} (${metricMode})`,
      ),
      'Total Trips',
      'Total Volume (m3)',
      'Share (%)',
      'Avg Load (m3)',
      'Avg Transit (min)',
      'On-Time SLA (%)',
    ];
    const rows = analysis.plantRows.map((p) => [
      p.id,
      p.name,
      ...analysis.buckets.map((b) => {
        const cell = p.hourly[b.key];
        if (!cell) return '0';
        return metricMode === 'volume' ? cell.m3.toFixed(1) : String(cell.trips);
      }),
      String(p.totalTrips),
      p.totalM3.toFixed(1),
      p.sharePct.toFixed(1),
      p.avgLoadM3.toFixed(2),
      p.avgTransitMs !== null ? (p.avgTransitMs / 60_000).toFixed(1) : '',
      p.slaPct !== null ? p.slaPct.toFixed(0) : '',
    ]);
    const totalRow = [
      'TOTAL',
      'All RMX Plants',
      ...analysis.buckets.map((b) => {
        let sum = 0;
        for (const p of analysis.plantRows) {
          const cell = p.hourly[b.key];
          if (cell) sum += metricMode === 'volume' ? cell.m3 : cell.trips;
        }
        return metricMode === 'volume' ? sum.toFixed(1) : String(sum);
      }),
      String(analysis.totalAllTrips),
      analysis.totalAllM3.toFixed(1),
      '100.0',
      analysis.totalAllTrips > 0 ? (analysis.totalAllM3 / analysis.totalAllTrips).toFixed(2) : '0.00',
      '',
      '',
    ];

    const csv = [header, ...rows, totalRow]
      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `adani-hourly-plant-analysis-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  if (!analysis) {
    return (
      <section className="bg-white border border-[#dce4f0] rounded-lg px-6 py-16 text-center space-y-3 shadow-2xs">
        <div className="w-11 h-11 mx-auto rounded-md bg-[#f3f6fb] border border-[#dce4f0] flex items-center justify-center">
          <BarChart3 className="w-5 h-5 text-[#0b74b0]" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-bold text-[#071936]">No dispatch data to analyze yet</h2>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Hourly dispatch trends, the 11-plant matrix, and transit SLA insights compile
            automatically once transit mixers are dispatched on this shift.
          </p>
        </div>
      </section>
    );
  }

  const activeInspectBucket =
    analysis.buckets.find((b) => b.key === (selectedHourKey ?? hoveredHourKey)) ?? null;

  const isVolume = metricMode === 'volume';
  const maxBar = Math.max(1, isVolume ? analysis.maxHourlyM3 : analysis.maxHourlyTrips);
  const maxCum = Math.max(1, isVolume ? analysis.scopedTotalM3 : analysis.scopedTotalTrips);

  // SVG chart geometry
  const svgWidth = Math.max(760, analysis.buckets.length * 56 + 116);
  const svgHeight = 290;
  const padLeft = 48;
  const padRight = 56;
  const padTop = 26;
  const padBottom = 46;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = svgHeight - padTop - padBottom;
  const slotW = plotW / Math.max(1, analysis.buckets.length);
  const barW = Math.min(36, Math.max(12, slotW * 0.62));

  const yTicks = [0, 0.25, 0.5, 0.75, 1];
  const cumPoints = analysis.buckets.map((b, i) => {
    const cx = padLeft + i * slotW + slotW / 2;
    const cumVal = isVolume ? b.cumulativeM3 : b.cumulativeTrips;
    const cy = padTop + plotH - (cumVal / maxCum) * plotH;
    return { x: cx, y: cy, val: cumVal };
  });
  const cumLinePath = cumPoints
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ');
  const showStacked = chartMode === 'stacked' && plantScope === 'ALL' && analysis.activePlants.length > 1;

  const formatMetric = (v: number) => (isVolume ? `${v.toFixed(1)} m³` : `${v} ${v === 1 ? 'trip' : 'trips'}`);

  return (
    <div className="space-y-6">
      {/* Analysis Filter & Control Bar */}
      <section className="bg-white border border-[#dce4f0] rounded-lg px-5 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3.5 shadow-2xs">
        <div className="space-y-0.5">
          <h2 className="text-sm font-bold text-[#071936]">
            Shift Dispatch Analysis
          </h2>
          <p className="text-xs text-slate-500">
            Hourly dispatch pace, plant-wise matrix, and transit summary across{' '}
            <span className="font-mono font-semibold text-[#071936] tabular-nums">
              {analysis.buckets.length}
            </span>{' '}
            {analysis.buckets.length === 1 ? 'hour' : 'hours'} ·{' '}
            <span className="font-mono font-semibold text-[#071936] tabular-nums">
              {analysis.activePlants.length}/{RMX_PLANTS.length}
            </span>{' '}
            plants active
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Metric Segmented Switch */}
          <div className="flex items-center gap-1 p-1 bg-[#f3f6fb] rounded-md border border-[#dce4f0]">
            <button
              type="button"
              onClick={() => setMetricMode('volume')}
              className={`px-3 py-1.5 text-xs font-medium rounded-[5px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                metricMode === 'volume'
                  ? 'bg-white text-[#071936] font-semibold shadow-2xs'
                  : 'text-slate-600 hover:text-[#071936]'
              }`}
            >
              Volume (m³)
            </button>
            <button
              type="button"
              onClick={() => setMetricMode('trips')}
              className={`px-3 py-1.5 text-xs font-medium rounded-[5px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                metricMode === 'trips'
                  ? 'bg-white text-[#071936] font-semibold shadow-2xs'
                  : 'text-slate-600 hover:text-[#071936]'
              }`}
            >
              Trips (TMs)
            </button>
          </div>

          {/* Plant Scope Selector */}
          <select
            value={plantScope}
            onChange={(e) => setPlantScope(e.target.value)}
            aria-label="Filter analysis by RMX plant"
            className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-[#071936] bg-white border border-[#dce4f0] rounded-md focus:outline-none focus:border-[#0b74b0]"
          >
            <option value="ALL">All {RMX_PLANTS.length} RMX Plants</option>
            {RMX_PLANTS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id} · {p.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleExportAnalysisCsv}
            className="min-h-[36px] px-3.5 py-1.5 text-xs font-semibold text-[#071936] bg-[#f3f6fb] border border-[#c6d4e8] hover:border-[#0b74b0] hover:bg-[#eaf2fb] rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Hourly CSV</span>
          </button>
        </div>
      </section>

      {/* 4 Compiled Key Findings */}
      <section className="bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#dce4f0]">
          <div className="p-5 space-y-1">
            <div className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5 text-[#0b74b0]" />
              <span>Peak Dispatch Hour</span>
            </div>
            <div className="font-mono text-xl font-bold text-[#071936] tabular-nums">
              {analysis.peakBucket ? analysis.peakBucket.shortLabel : '—'}
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">
              {analysis.peakBucket
                ? `${analysis.peakBucket.totalM3.toFixed(1)} m³ · ${analysis.peakBucket.totalTrips} trips`
                : 'No hourly peak yet'}
            </div>
          </div>

          <div className="p-5 space-y-1">
            <div className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
              <Gauge className="w-3.5 h-3.5 text-[#75479c]" />
              <span>Average Hourly Pace</span>
            </div>
            <div className="font-mono text-xl font-bold text-[#071936] tabular-nums">
              {isVolume
                ? `${analysis.avgHourlyM3.toFixed(1)} m³/hr`
                : `${analysis.avgHourlyTrips.toFixed(1)} trips/hr`}
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">
              {isVolume
                ? `${analysis.avgHourlyTrips.toFixed(1)} trips/hr`
                : `${analysis.avgHourlyM3.toFixed(1)} m³/hr`}
              {analysis.etaHours !== null
                ? ` · ~${analysis.etaHours.toFixed(1)}h to target`
                : ''}
            </div>
          </div>

          <div className="p-5 space-y-1">
            <div className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
              <Factory className="w-3.5 h-3.5 text-[#071936]" />
              <span>Top Contributing Plant</span>
            </div>
            <div className="font-mono text-xl font-bold text-[#071936] tabular-nums truncate">
              {analysis.topPlant && analysis.topPlant.totalM3 > 0 ? analysis.topPlant.id : '—'}
            </div>
            <div className="text-xs text-slate-500 truncate">
              {analysis.topPlant && analysis.topPlant.totalM3 > 0 ? (
                <>
                  <span className="font-mono tabular-nums font-semibold text-[#071936]">
                    {analysis.topPlant.totalM3.toFixed(1)} m³ ({analysis.topPlant.sharePct.toFixed(0)}%)
                  </span>{' '}
                  · {analysis.topPlant.name}
                </>
              ) : (
                'Waiting for dispatches'
              )}
            </div>
          </div>

          <div className="p-5 space-y-1">
            <div className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-emerald-700" />
              <span>Transit SLA Performance</span>
            </div>
            <div className="font-mono text-xl font-bold text-[#071936] tabular-nums">
              {analysis.slaPct !== null ? `${analysis.slaPct.toFixed(0)}% on time` : 'Pending'}
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">
              {analysis.avgTransitMs !== null
                ? `Avg ${formatShortMinutes(analysis.avgTransitMs)} · ${analysis.transitSampleCount} arrived`
                : `${analysis.currentlyOverdue} overdue en route`}
            </div>
          </div>
        </div>
      </section>

      {/* Hourly Dispatch & Cumulative Trend Chart */}
      <section className="bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
        <div className="px-5 py-4 border-b border-[#dce4f0] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-[#071936]">
              Hourly Dispatch &amp; Cumulative Trend
              {plantScope !== 'ALL' && (
                <span className="font-mono font-semibold text-[#0b74b0]"> · {plantScope}</span>
              )}
            </h3>
            <p className="text-xs text-slate-500">
              Bars show hourly {isVolume ? 'dispatched volume (m³)' : 'trip count'} · line tracks
              cumulative shift total · click any bar for the plant split
            </p>
          </div>

          {plantScope === 'ALL' && analysis.activePlants.length > 1 && (
            <div className="flex items-center gap-1 p-1 bg-[#f3f6fb] rounded-md border border-[#dce4f0] self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setChartMode('total')}
                className={`px-2.5 py-1 text-xs font-medium rounded-[5px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  chartMode === 'total'
                    ? 'bg-white text-[#071936] font-semibold shadow-2xs'
                    : 'text-slate-600 hover:text-[#071936]'
                }`}
              >
                Combined
              </button>
              <button
                type="button"
                onClick={() => setChartMode('stacked')}
                className={`px-2.5 py-1 text-xs font-medium rounded-[5px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  chartMode === 'stacked'
                    ? 'bg-white text-[#071936] font-semibold shadow-2xs'
                    : 'text-slate-600 hover:text-[#071936]'
                }`}
              >
                By Plant
              </button>
            </div>
          )}
        </div>

        <div className="p-5 space-y-4">
          {/* Interactive Legend */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-[2px] bg-[#0b74b0] inline-block" />
              <span>Hourly {isVolume ? 'm³' : 'trips'}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 h-[2px] bg-[#75479c] inline-block rounded-full" />
              <span>Cumulative ({formatMetric(isVolume ? analysis.scopedTotalM3 : analysis.scopedTotalTrips)})</span>
            </span>
            {showStacked && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-2 border-l border-[#dce4f0]">
                {analysis.activePlants.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPlantScope(p.id)}
                    className="inline-flex items-center gap-1 text-[11px] font-mono font-medium text-slate-600 hover:text-[#071936] cursor-pointer"
                    title={`Focus ${p.id} · ${p.name}`}
                  >
                    <span
                      className="w-2 h-2 rounded-[2px] inline-block"
                      style={{ backgroundColor: plantColorMap.get(p.id) }}
                    />
                    <span>{p.id}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Scrollable SVG Chart */}
          <div className="overflow-x-auto">
            <svg
              viewBox={`0 0 ${svgWidth} ${svgHeight}`}
              className="w-full min-w-[680px] h-auto block"
              role="img"
              aria-label="Hourly dispatch bar chart with cumulative trend line"
            >
              {/* Horizontal Grid Lines + Left/Right Axis Labels */}
              {yTicks.map((t) => {
                const y = padTop + plotH - t * plotH;
                const leftVal = maxBar * t;
                const rightVal = maxCum * t;
                return (
                  <g key={t}>
                    <line
                      x1={padLeft}
                      y1={y}
                      x2={svgWidth - padRight}
                      y2={y}
                      stroke={t === 0 ? '#c5d2e4' : '#eaf0f8'}
                      strokeWidth="1"
                    />
                    <text
                      x={padLeft - 8}
                      y={y + 3.5}
                      textAnchor="end"
                      fill="#64748b"
                      fontSize="10"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {isVolume ? Math.round(leftVal) : Math.round(leftVal)}
                    </text>
                    <text
                      x={svgWidth - padRight + 8}
                      y={y + 3.5}
                      textAnchor="start"
                      fill="#75479c"
                      fontSize="10"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {isVolume ? `${Math.round(rightVal)}` : `${Math.round(rightVal)}`}
                    </text>
                  </g>
                );
              })}

              {/* Axis captions */}
              <text
                x={padLeft}
                y={13}
                fill="#64748b"
                fontSize="9.5"
                fontWeight="600"
                fontFamily="JetBrains Mono, monospace"
              >
                {isVolume ? 'm³/hr' : 'Trips/hr'}
              </text>
              <text
                x={svgWidth - padRight}
                y={13}
                textAnchor="end"
                fill="#75479c"
                fontSize="9.5"
                fontWeight="600"
                fontFamily="JetBrains Mono, monospace"
              >
                {isVolume ? 'Cum. m³' : 'Cum. Trips'}
              </text>

              {/* Hourly Bars */}
              {analysis.buckets.map((b, i) => {
                const cx = padLeft + i * slotW + slotW / 2;
                const bx = cx - barW / 2;
                const val = isVolume ? b.totalM3 : b.totalTrips;
                const barH = (val / maxBar) * plotH;
                const by = padTop + plotH - barH;
                const isSelected = selectedHourKey === b.key;
                const isHovered = hoveredHourKey === b.key;
                const isPeak = analysis.peakBucket?.key === b.key && val > 0;

                // Build stacked segments when viewing by plant
                const segments: { plantId: string; h: number; y: number; color: string; val: number }[] = [];
                if (showStacked && val > 0) {
                  let curBottom = padTop + plotH;
                  for (const plant of analysis.activePlants) {
                    const cell = b.byPlant[plant.id];
                    if (!cell) continue;
                    const segVal = isVolume ? cell.m3 : cell.trips;
                    const segH = (segVal / maxBar) * plotH;
                    curBottom -= segH;
                    segments.push({
                      plantId: plant.id,
                      h: segH,
                      y: curBottom,
                      color: plantColorMap.get(plant.id) ?? '#0b74b0',
                      val: segVal,
                    });
                  }
                }

                return (
                  <g
                    key={b.key}
                    className="cursor-pointer"
                    onMouseEnter={() => setHoveredHourKey(b.key)}
                    onMouseLeave={() => setHoveredHourKey((prev) => (prev === b.key ? null : prev))}
                    onClick={() =>
                      setSelectedHourKey((prev) => (prev === b.key ? null : b.key))
                    }
                  >
                    <title>
                      {b.fullLabel}: {b.totalM3.toFixed(1)} m³ · {b.totalTrips} trips · Cumulative{' '}
                      {b.cumulativeM3.toFixed(1)} m³
                    </title>

                    {/* Invisible full-height hit area */}
                    <rect
                      x={padLeft + i * slotW}
                      y={padTop}
                      width={slotW}
                      height={plotH}
                      fill={isSelected ? '#0b74b0' : isHovered ? '#e2e8f0' : 'transparent'}
                      fillOpacity={isSelected ? 0.09 : isHovered ? 0.35 : 0}
                    />

                    {showStacked ? (
                      segments.map((seg) => (
                        <rect
                          key={seg.plantId}
                          x={bx}
                          y={seg.y}
                          width={barW}
                          height={Math.max(1.5, seg.h)}
                          fill={seg.color}
                          stroke="#ffffff"
                          strokeWidth="0.6"
                        />
                      ))
                    ) : (
                      val > 0 && (
                        <rect
                          x={bx}
                          y={by}
                          width={barW}
                          height={Math.max(2, barH)}
                          rx={2}
                          fill={isSelected ? '#071936' : isPeak ? '#0b74b0' : '#3b82b6'}
                        />
                      )
                    )}

                    {/* Value label above bar if space permits */}
                    {val > 0 && (analysis.buckets.length <= 24 || isPeak || isSelected || isHovered) && (
                      <text
                        x={cx}
                        y={Math.max(padTop - 4, by - 5)}
                        textAnchor="middle"
                        fill={isSelected || isPeak ? '#071936' : '#475569'}
                        fontSize="9.5"
                        fontWeight={isPeak || isSelected ? '700' : '600'}
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {isVolume ? val.toFixed(0) : val}
                      </text>
                    )}

                    {/* X-axis hour label */}
                    <text
                      x={cx}
                      y={padTop + plotH + 17}
                      textAnchor="middle"
                      fill={isSelected ? '#071936' : '#64748b'}
                      fontSize="10"
                      fontWeight={isSelected ? '700' : '500'}
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {b.shortLabel}
                    </text>

                    {(i === 0 && analysis.isMultiDay) || b.dayChanged ? (
                      <text
                        x={cx}
                        y={padTop + plotH + 31}
                        textAnchor="middle"
                        fill="#0b74b0"
                        fontSize="8.5"
                        fontWeight="600"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {b.dayLabel}
                      </text>
                    ) : null}
                  </g>
                );
              })}

              {/* Cumulative Trend Line */}
              <path
                d={cumLinePath}
                fill="none"
                stroke="#75479c"
                strokeWidth="2.2"
                strokeLinejoin="round"
                strokeLinecap="round"
                className="pointer-events-none"
              />
              {cumPoints.map((pt, i) => {
                const b = analysis.buckets[i];
                const isFocus = selectedHourKey === b.key || hoveredHourKey === b.key;
                return (
                  <circle
                    key={`pt-${b.key}`}
                    cx={pt.x}
                    cy={pt.y}
                    r={isFocus ? 4.5 : 2.8}
                    fill={isFocus ? '#75479c' : '#ffffff'}
                    stroke="#75479c"
                    strokeWidth="2"
                    className="pointer-events-none"
                  />
                );
              })}
            </svg>
          </div>

          {/* Inline Hour Detail Strip */}
          {activeInspectBucket ? (
            <div className="bg-[#f7f9fc] border border-[#dce4f0] rounded-md px-4 py-3 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-[#071936] font-mono tabular-nums">
                  {activeInspectBucket.fullLabel}
                  {selectedHourKey === activeInspectBucket.key && (
                    <span className="ml-2 font-sans font-normal text-slate-500">
                      (pinned · click bar again to release)
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-600 font-mono tabular-nums">
                  {activeInspectBucket.totalM3.toFixed(1)} m³ dispatched ·{' '}
                  {activeInspectBucket.totalTrips} trips · Cumulative{' '}
                  {activeInspectBucket.cumulativeM3.toFixed(1)} m³
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                {Object.entries(activeInspectBucket.byPlant).length === 0 ? (
                  <span className="text-slate-500">No dispatches in this hour</span>
                ) : (
                  Object.entries(activeInspectBucket.byPlant)
                    .sort((a, b) => b[1].m3 - a[1].m3)
                    .map(([pId, val]) => (
                      <span key={pId} className="inline-flex items-center gap-1 font-mono tabular-nums">
                        <span
                          className="w-2 h-2 rounded-[2px]"
                          style={{ backgroundColor: plantColorMap.get(pId) }}
                        />
                        <strong className="text-[#071936]">{pId}</strong>
                        <span className="text-slate-600">
                          {isVolume ? `${val.m3.toFixed(1)}m³` : `${val.trips}t`}
                        </span>
                      </span>
                    ))
                )}
              </div>
            </div>
          ) : (
            <div className="text-xs text-slate-500">
              Hover or click any hour bar above to inspect the plant-wise split for that slot.
            </div>
          )}
        </div>
      </section>

      {/* Plant-Wise Hourly Dispatch Matrix */}
      <section className="bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
        <div className="px-5 py-4 border-b border-[#dce4f0] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div>
            <h3 className="text-sm font-bold text-[#071936]">
              Plant-Wise Hourly Dispatch Matrix ({RMX_PLANTS.length} Plants)
            </h3>
            <p className="text-xs text-slate-500">
              Showing {isVolume ? 'volume in m³' : 'trip count'} per hour · click a plant row to
              focus the trend chart above
            </p>
          </div>
          {plantScope !== 'ALL' && (
            <button
              type="button"
              onClick={() => setPlantScope('ALL')}
              className="text-xs font-semibold text-[#0b74b0] hover:text-[#071936] self-start sm:self-auto cursor-pointer"
            >
              Show All Plants in Chart
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#dce4f0] bg-[#f7f9fc] text-slate-500 font-semibold">
                <th className="py-2.5 px-4 sticky left-0 z-10 bg-[#f7f9fc] border-r border-[#eaf0f8] whitespace-nowrap">
                  Plant
                </th>
                {analysis.buckets.map((b) => (
                  <th
                    key={b.key}
                    className={`py-2.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap ${
                      selectedHourKey === b.key ? 'bg-[#0b74b0]/12 text-[#071936]' : ''
                    }`}
                  >
                    <div>{b.shortLabel}</div>
                    {analysis.isMultiDay && b.dayChanged && (
                      <div className="text-[9.5px] font-medium text-[#0b74b0]">{b.dayLabel}</div>
                    )}
                  </th>
                ))}
                <th className="py-2.5 px-3 text-right border-l border-[#dce4f0] whitespace-nowrap">
                  Total Trips
                </th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Total m³</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Share</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Avg Transit</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">On-Time SLA</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eaf0f8]">
              {analysis.plantRows.map((plant) => {
                const isSelected = plantScope === plant.id;
                const isIdle = plant.totalTrips === 0;
                const maxCell = Math.max(1, isVolume ? analysis.maxCellM3 : analysis.maxCellTrips);

                return (
                  <tr
                    key={plant.id}
                    onClick={() => setPlantScope(isSelected ? 'ALL' : plant.id)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[#0b74b0]/8'
                        : isIdle
                          ? 'text-slate-400 hover:bg-[#f7faff]'
                          : 'hover:bg-[#f7faff]'
                    }`}
                  >
                    <td
                      className={`py-2.5 px-4 sticky left-0 z-10 border-r border-[#eaf0f8] whitespace-nowrap ${
                        isSelected ? 'bg-[#edf5fb]' : 'bg-white'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2 h-2 rounded-[2px] shrink-0"
                          style={{
                            backgroundColor: isIdle ? '#cbd5e1' : plantColorMap.get(plant.id),
                          }}
                        />
                        <span className={`font-mono font-bold ${isIdle ? 'text-slate-400' : 'text-[#071936]'}`}>
                          {plant.id}
                        </span>
                        <span className={`truncate max-w-[170px] ${isIdle ? 'text-slate-400' : 'text-slate-700 font-medium'}`}>
                          {plant.name}
                        </span>
                      </div>
                    </td>

                    {analysis.buckets.map((b) => {
                      const cell = plant.hourly[b.key];
                      const val = cell ? (isVolume ? cell.m3 : cell.trips) : 0;
                      const intensity = val > 0 ? Math.min(1, val / maxCell) : 0;
                      const alpha = intensity > 0 ? 0.08 + intensity * 0.34 : 0;
                      return (
                        <td
                          key={b.key}
                          className="py-2.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap"
                          style={
                            alpha > 0
                              ? { backgroundColor: `rgba(11, 116, 176, ${alpha.toFixed(2)})` }
                              : undefined
                          }
                        >
                          {val > 0 ? (
                            <span
                              className={
                                intensity > 0.6 ? 'font-bold text-[#071936]' : 'font-semibold text-[#0e2750]'
                              }
                            >
                              {isVolume ? val.toFixed(1) : val}
                            </span>
                          ) : (
                            <span className="text-slate-300">·</span>
                          )}
                        </td>
                      );
                    })}

                    <td className="py-2.5 px-3 text-right font-mono tabular-nums border-l border-[#dce4f0] font-semibold">
                      {plant.totalTrips}
                    </td>
                    <td className={`py-2.5 px-3 text-right font-mono tabular-nums font-bold ${isIdle ? 'text-slate-400' : 'text-[#071936]'}`}>
                      {plant.totalM3.toFixed(1)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {plant.sharePct > 0 ? `${plant.sharePct.toFixed(1)}%` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatShortMinutes(plant.avgTransitMs)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                      {plant.slaPct !== null ? (
                        <span
                          className={
                            plant.slaPct >= 85
                              ? 'text-emerald-700'
                              : plant.slaPct >= 65
                                ? 'text-amber-700'
                                : 'text-[#bd3861]'
                          }
                        >
                          {plant.slaPct.toFixed(0)}%
                        </span>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-[#c5d2e4] bg-[#f7f9fc] font-mono text-xs font-bold text-[#071936]">
                <td className="py-2.5 px-4 sticky left-0 z-10 bg-[#f7f9fc] border-r border-[#dce4f0] whitespace-nowrap">
                  All Plants Total
                </td>
                {analysis.buckets.map((b) => {
                  let sum = 0;
                  for (const p of analysis.plantRows) {
                    const cell = p.hourly[b.key];
                    if (cell) sum += isVolume ? cell.m3 : cell.trips;
                  }
                  return (
                    <td key={`tot-${b.key}`} className="py-2.5 px-2.5 text-right tabular-nums whitespace-nowrap">
                      {sum > 0 ? (isVolume ? sum.toFixed(1) : sum) : '0'}
                    </td>
                  );
                })}
                <td className="py-2.5 px-3 text-right tabular-nums border-l border-[#dce4f0]">
                  {analysis.totalAllTrips}
                </td>
                <td className="py-2.5 px-3 text-right tabular-nums">
                  {analysis.totalAllM3.toFixed(1)}
                </td>
                <td className="py-2.5 px-3 text-right tabular-nums">100%</td>
                <td className="py-2.5 px-3 text-right tabular-nums">
                  {formatShortMinutes(analysis.avgTransitMs)}
                </td>
                <td className="py-2.5 px-4 text-right tabular-nums">
                  {analysis.slaPct !== null ? `${analysis.slaPct.toFixed(0)}%` : '—'}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {/* Secondary Compiled Breakdown: Zone Flow & Fleet / Quality Checks */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-6 bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
          <div className="px-5 py-4 border-b border-[#dce4f0]">
            <h3 className="text-sm font-bold text-[#071936]">
              Zone &amp; Pump Turnaround Breakdown
            </h3>
            <p className="text-xs text-slate-500">
              Unloaded volume, waiting loads, and average bay unloading time per zone
            </p>
          </div>
          <div className="divide-y divide-[#eaf0f8]">
            {analysis.zoneAnalysis.map((z) => {
              const totalZoneM3 = z.completedM3 + z.pendingM3;
              const share =
                analysis.scopedTotalM3 > 0 ? (totalZoneM3 / analysis.scopedTotalM3) * 100 : 0;
              return (
                <div key={z.id} className="px-5 py-4 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-[#071936] font-mono">
                        {z.id} ZONE <span className="font-normal text-slate-500">· {z.pumpRange}</span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {z.topPumpName
                          ? `Top pump: ${z.topPumpName} (${z.topPumpM3.toFixed(1)} m³)`
                          : 'No completed pours assigned yet'}
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <div className="text-xs font-bold text-[#071936]">
                        {z.completedM3.toFixed(1)} m³ unloaded
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {z.pendingCount > 0 ? `${z.pendingM3.toFixed(1)} m³ waiting` : '0 waiting'} ·{' '}
                        {z.avgUnloadMs !== null ? `Avg bay ${formatShortMinutes(z.avgUnloadMs)}` : 'No bay avg'}
                      </div>
                    </div>
                  </div>
                  <div className="w-full h-1.5 bg-[#eaf0f8] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#75479c] rounded-full transition-all duration-300"
                      style={{ width: `${totalZoneM3 > 0 ? Math.max(4, share) : 0}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="xl:col-span-6 bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
          <div className="px-5 py-4 border-b border-[#dce4f0]">
            <h3 className="text-sm font-bold text-[#071936]">
              Transit, Fleet &amp; Concrete Checks
            </h3>
            <p className="text-xs text-slate-500">
              Compiled cycle times, load average, mixer rotation, and mix temperature
            </p>
          </div>

          <div className="grid grid-cols-2 divide-y divide-x divide-[#eaf0f8]">
            <div className="p-4 space-y-1">
              <div className="text-[11.5px] text-slate-500">Avg Load Size</div>
              <div className="font-mono text-lg font-bold text-[#071936] tabular-nums">
                {analysis.avgLoadM3.toFixed(2)} m³
              </div>
              <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                {analysis.scopedTotalTrips} total trips
              </div>
            </div>

            <div className="p-4 space-y-1">
              <div className="text-[11.5px] text-slate-500">Transit Time Range</div>
              <div className="font-mono text-lg font-bold text-[#071936] tabular-nums">
                {formatShortMinutes(analysis.avgTransitMs)}
              </div>
              <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                {analysis.minTransitMs !== null && analysis.maxTransitMs !== null
                  ? `Fast ${formatShortMinutes(analysis.minTransitMs)} · Slow ${formatShortMinutes(analysis.maxTransitMs)}`
                  : 'Waiting for arrivals'}
              </div>
            </div>

            <div className="p-4 space-y-1">
              <div className="text-[11.5px] text-slate-500 flex items-center gap-1">
                <Truck className="w-3 h-3 text-[#0b74b0]" />
                <span>Unique TMs Used</span>
              </div>
              <div className="font-mono text-lg font-bold text-[#071936] tabular-nums">
                {analysis.uniqueMixersCount}
              </div>
              <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                Avg unloading {analysis.avgUnloadMs !== null ? formatDuration(analysis.avgUnloadMs) : '—'}
              </div>
            </div>

            <div className="p-4 space-y-1">
              <div className="text-[11.5px] text-slate-500 flex items-center gap-1">
                <Thermometer className="w-3 h-3 text-amber-700" />
                <span>Mix Temperature</span>
              </div>
              <div className="font-mono text-lg font-bold text-[#071936] tabular-nums">
                {analysis.avgTempC !== null ? `${analysis.avgTempC.toFixed(1)} °C` : '—'}
              </div>
              <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                {analysis.tempSampleCount > 0 && analysis.minTempC !== null && analysis.maxTempC !== null
                  ? `${analysis.minTempC.toFixed(1)}–${analysis.maxTempC.toFixed(1)}°C (${analysis.tempSampleCount} logged)`
                  : 'No temps recorded'}
              </div>
            </div>
          </div>

          {analysis.topMixers.length > 0 && (
            <div className="px-5 py-3.5 border-t border-[#eaf0f8] bg-[#f7f9fc] flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-500 font-medium">Most active TMs:</span>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums">
                {analysis.topMixers.map((tm) => (
                  <span key={tm.tmNumber} className="text-[#071936]">
                    <strong>{tm.tmNumber}</strong>{' '}
                    <span className="text-slate-500">
                      ({tm.trips} trips · {tm.m3.toFixed(0)}m³)
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {plantScope !== 'ALL' && onSelectPlantInOverview && (
            <div className="px-5 py-3 border-t border-[#eaf0f8] flex justify-end">
              <button
                type="button"
                onClick={() => onSelectPlantInOverview(plantScope)}
                className="text-xs font-semibold text-[#0b74b0] hover:text-[#071936] cursor-pointer"
              >
                Open {plantScope} trips in Live Overview →
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
