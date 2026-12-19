import type { UnloadingZone } from '../types/domain';

export interface RmxPlant {
  id: string;
  vendorCode: string;
  name: string;
}

export interface UnloadingPoint {
  id: string;
  name: string;
  pumpRef: string;
  targetM3: number;
}

export interface UnloadingPump {
  id: string;
  number: number;
  name: string;
  zone: UnloadingZone;
}

export interface UnloadingZoneMeta {
  id: UnloadingZone;
  label: string;
  pumpRange: string;
  pumpCount: number;
}

export const RMX_PLANTS: RmxPlant[] = [
  { id: 'RMX-01', vendorCode: '751153', name: 'LCC READYMIX CONCRETE PVT LTD' },
  { id: 'RMX-02', vendorCode: '739780', name: 'LEXUS CONCRETE AND CONSTRUCTION LLP' },
  { id: 'RMX-03', vendorCode: '752848', name: 'VNS READYMIX' },
  { id: 'RMX-04', vendorCode: '752060', name: 'PEMMASANI INFRA TECH INDIA PVT LTD' },
  { id: 'RMX-05', vendorCode: '751742', name: 'SRI VENKATA NARASIMHA INDUSTRIES' },
  { id: 'RMX-06', vendorCode: '916008132', name: 'NUVOCO 1' },
  { id: 'RMX-07', vendorCode: '916008132', name: 'NUVOCO 2' },
  { id: 'RMX-08', vendorCode: '916008541', name: 'RMC READYMIX INDIA CONCRETE' },
  { id: 'RMX-09', vendorCode: '286701', name: 'SARVANI INDUSTRIES PVT LTD (Unit 1)' },
  { id: 'RMX-10', vendorCode: '286701', name: 'SARVANI INDUSTRIES PVT LTD (Unit 2)' },
  { id: 'RMX-11', vendorCode: 'NS6W', name: 'ACC- RMX VIJAYAWADA PLANT' },
  { id: 'RMX-12', vendorCode: '', name: 'VCPL' },
];

export const CONFIRMED_TM_NUMBERS: readonly string[] = [
  'AP07TG4636',
  'AP07TG4960',
  'AP07TG4961',
  'AP07TG5513',
  'AP07TH1274',
  'AP07TH6242',
  'AP07TH6243',
  'AP07UP5036',
  'AP07UP5038',
  'AP07UU8905',
  'AP07UU9220',
  'AP07UU9223',
  'AP28Y0607',
  'AP29Y0609',
  'AP39UM3467',
  'AP39UP1415',
  'AP39UP2234',
  'AP39UP5217',
  'AP39UQ2858',
  'AP39UQ4388',
  'AP39UQ5468',
  'AP39UQ5828',
  'AP39UQ6189',
  'AP39UQ6368',
  'AP39UQ7988',
  'AP39UQ8943',
  'AP39UQ8944',
  'AP39UQ8945',
  'AP39UQ8946',
  'AP39UQ8947',
  'AP39UU6455',
  'AP39UU9219',
  'AP39UU9637',
  'AP39UY4388',
  'AP39UY5288',
  'AP39UY7178',
  'AP39VB1615',
  'AP39VB1660',
  'AP39VD6554',
  'AP39VD6556',
  'AP39VD6557',
  'AP39VD6559',
  'AP39VD6560',
  'AP39VV7840',
  'AP39VV7841',
  'AP39VV7842',
  'AP39VV7843',
  'AP39VV7844',
  'AP39WE8846',
  'AP39WE8847',
  'AP39WE8848',
  'AP39WE9991',
  'AP39WF2428',
  'AP39WF3138',
  'AP39WF3148',
  'AP39WF3588',
  'AP39WF6288',
  'AP39WF7188',
  'AP39WG0488',
  'AP39WG0489',
  'AP39WP1878',
  'AP39WP6378',
  'AP39WP7278',
  'AP39WP7998',
  'AP39WP8988',
  'AP39WP9978',
  'AP39WQ1601',
  'AP39WQ1602',
  'AP39WQ1604',
  'AP39WQ1605',
  'AP39WR0088',
  'AP39WR3377',
  'AP39WR4466',
  'AP39WR4477',
  'AP39WR5577',
  'AP39WR5588',
  'AP39WR6688',
  'AP39WR7788',
  'AP39WU1178',
  'AP39WU1180',
  'AP39WU3566',
  'AP39WU6313',
  'AP39WU9970',
  'AP39WU9971',
  'AP39WY9322',
  'AP39WY9324',
  'KA01AM3691',
  'KA01AM4236',
  'KA01AM7223',
  'TG07V4792',
  'TG07V4793',
  'TG07V4794',
  'TG07V4795',
  'TG07V4796',
  'TG07V4797',
  'TG07V4798',
  'TG07W3547',
  'TG07W3548',
  'TG07W3550',
  'TG07W3551',
  'TG07W3552',
  'TG07Y1947',
  'TG07Y1948',
  'TG07Y1949',
  'TG08T8238',
  'TG08T8239',
  'TG08V0384',
  'TG08V0385',
  'TG08V0386',
  'TG08V0388',
  'TG08V8384',
  'TG09U5065',
  'TG09U5066',
  'TG09U5068',
  'TG09U5069',
  'TG09U5070',
  'TG12T2015',
  'TG12T2018',
  'TG12T2019',
  'TG12T2020',
  'TG12T2021',
  'TS08UL1945',
  'TS08UL2486',
  'TS08UL7255',
  'TS08UM0712',
  'TS08UM0713',
  'TS08UM1301',
];

export const UNLOADING_POINTS: UnloadingPoint[] = [
  { id: 'UP-01', name: 'Unloading point', pumpRef: '15 Pumps · SOUTH · EAST · NORTH', targetM3: 21000 },
];

export const UNLOADING_ZONES: UnloadingZoneMeta[] = [
  { id: 'SOUTH', label: 'SOUTH Zone', pumpRange: 'PUMP 1 – PUMP 6', pumpCount: 6 },
  { id: 'EAST', label: 'EAST Zone', pumpRange: 'PUMP 7 – PUMP 11', pumpCount: 5 },
  { id: 'NORTH', label: 'NORTH Zone', pumpRange: 'PUMP 12 – PUMP 15', pumpCount: 4 },
];

export const UNLOADING_PUMPS: UnloadingPump[] = [
  { id: 'PUMP-01', number: 1, name: 'PUMP 1', zone: 'SOUTH' },
  { id: 'PUMP-02', number: 2, name: 'PUMP 2', zone: 'SOUTH' },
  { id: 'PUMP-03', number: 3, name: 'PUMP 3', zone: 'SOUTH' },
  { id: 'PUMP-04', number: 4, name: 'PUMP 4', zone: 'SOUTH' },
  { id: 'PUMP-05', number: 5, name: 'PUMP 5', zone: 'SOUTH' },
  { id: 'PUMP-06', number: 6, name: 'PUMP 6', zone: 'SOUTH' },
  { id: 'PUMP-07', number: 7, name: 'PUMP 7', zone: 'EAST' },
  { id: 'PUMP-08', number: 8, name: 'PUMP 8', zone: 'EAST' },
  { id: 'PUMP-09', number: 9, name: 'PUMP 9', zone: 'EAST' },
  { id: 'PUMP-10', number: 10, name: 'PUMP 10', zone: 'EAST' },
  { id: 'PUMP-11', number: 11, name: 'PUMP 11', zone: 'EAST' },
  { id: 'PUMP-12', number: 12, name: 'PUMP 12', zone: 'NORTH' },
  { id: 'PUMP-13', number: 13, name: 'PUMP 13', zone: 'NORTH' },
  { id: 'PUMP-14', number: 14, name: 'PUMP 14', zone: 'NORTH' },
  { id: 'PUMP-15', number: 15, name: 'PUMP 15', zone: 'NORTH' },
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

export function getPumpById(pumpId: string): UnloadingPump | undefined {
  return UNLOADING_PUMPS.find((p) => p.id === pumpId);
}

export function getPumpsByZone(zone: UnloadingZone): UnloadingPump[] {
  return UNLOADING_PUMPS.filter((p) => p.zone === zone);
}

export function getDefaultBayIndexForPlantIndex(plantIdx: number): number {
  const safeIdx = Math.max(0, Math.min(RMX_PLANTS.length - 1, plantIdx));
  return Math.min(
    UNLOADING_POINTS.length - 1,
    Math.floor((safeIdx * UNLOADING_POINTS.length) / Math.max(1, RMX_PLANTS.length)),
  );
}

export function getDefaultBayIdForPlant(plantId: string): string {
  const pIdx = RMX_PLANTS.findIndex((p) => p.id === plantId);
  const bayIdx = getDefaultBayIndexForPlantIndex(pIdx >= 0 ? pIdx : 0);
  return UNLOADING_POINTS[bayIdx]?.id || 'UP-01';
}

export function normalizeTmId(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 24);
}

export function formatTmNumber(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '-').slice(0, 24);
}

const TRIP_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function generateTripCode(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');

  let suffix = '';
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const bytes = new Uint8Array(6);
    globalThis.crypto.getRandomValues(bytes);
    for (let i = 0; i < bytes.length; i += 1) {
      suffix += TRIP_CODE_ALPHABET[bytes[i] % TRIP_CODE_ALPHABET.length];
    }
  } else {
    suffix = Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, 'X');
  }
  return `TRP-${hh}${mm}-${suffix}`;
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
