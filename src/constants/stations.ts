export interface RmxPlant {
  id: string;
  name: string;
  zone: string;
  capacityM3PerHr: number;
}

export interface UnloadingPoint {
  id: string;
  name: string;
  pumpRef: string;
  targetM3: number;
}

export const RMX_PLANTS: RmxPlant[] = [
  { id: 'RMX-01', name: 'North Batching Plant', zone: 'North Corridor', capacityM3PerHr: 90 },
  { id: 'RMX-02', name: 'East Yard Batching', zone: 'East Sector', capacityM3PerHr: 75 },
  { id: 'RMX-03', name: 'Industrial Park RMX', zone: 'Midland Park', capacityM3PerHr: 90 },
  { id: 'RMX-04', name: 'West Quarry Plant', zone: 'West Belt', capacityM3PerHr: 80 },
  { id: 'RMX-05', name: 'Riverfront Batching', zone: 'River Quay', capacityM3PerHr: 75 },
  { id: 'RMX-06', name: 'Central Hub RMX', zone: 'Central Site', capacityM3PerHr: 100 },
  { id: 'RMX-07', name: 'Highway 9 Plant', zone: 'Expressway', capacityM3PerHr: 75 },
  { id: 'RMX-08', name: 'South Sector RMX', zone: 'South Gate', capacityM3PerHr: 80 },
  { id: 'RMX-09', name: 'Port Terminal Plant', zone: 'Dock Road', capacityM3PerHr: 70 },
  { id: 'RMX-10', name: 'Airport Zone RMX', zone: 'East Link', capacityM3PerHr: 85 },
];

export const UNLOADING_POINTS: UnloadingPoint[] = [
  { id: 'UP-01', name: 'Foundation Raft A', pumpRef: 'Boom Pump 1 & 2', targetM3: 5500 },
  { id: 'UP-02', name: 'Core Wall Pump Bay', pumpRef: 'Static Line Pump 3', targetM3: 4200 },
  { id: 'UP-03', name: 'Pier Cap North', pumpRef: 'Boom Pump 4', targetM3: 3800 },
  { id: 'UP-04', name: 'Podium Slab Zone B', pumpRef: 'Placing Boom 5', targetM3: 4100 },
  { id: 'UP-05', name: 'Deck Pour East', pumpRef: 'Boom Pump 6', targetM3: 3400 },
];

export const DEFAULT_CAMPAIGN_CONFIG = {
  projectName: 'Continuous Concrete Pour — 21,000 m³ Supply',
  targetVolumeM3: 21000,
  warningMinutes: 45,
  overdueMinutes: 60,
};

export const ADMIN_BOOTSTRAP_EMAIL = 'yousufceh@gmail.com';

export const PRESET_QUANTITIES = [6, 7, 7.5, 8, 9];

export function getPlantById(plantId: string): RmxPlant | undefined {
  return RMX_PLANTS.find((p) => p.id === plantId);
}

export function getPointById(pointId: string): UnloadingPoint | undefined {
  return UNLOADING_POINTS.find((u) => u.id === pointId);
}

export function normalizeTmId(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 24);
}

export function formatTmNumber(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '-').slice(0, 24);
}

export function generateTripCode(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `TRP-${hh}${mm}-${rand}`;
}

export function formatDuration(ms: number): string {
  const safeMs = Math.max(0, ms);
  const totalSec = Math.floor(safeMs / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatShortTime(date: Date | null): string {
  if (!date) return '—';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}
