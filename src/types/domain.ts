export type TripStatus = 'IN_TRANSIT' | 'ARRIVED' | 'COMPLETED';

export type MixerStatus = 'AVAILABLE' | 'IN_TRANSIT' | 'ARRIVED';

export type UnloadingZone = 'SOUTH' | 'EAST' | 'NORTH';

export interface ProjectConfig {
  projectName: string;
  targetVolumeM3: number;
  warningMinutes: number;
  overdueMinutes: number;
  pinProtected: boolean;
  shiftEpoch?: string;
  updatedAt: string | null;
}

export interface TripRecord {
  id: string;
  tripCode: string;
  tmId: string;
  tmNumber: string;
  plantId: string;
  plantName: string;
  quantityM3: number;
  batchNumber: string;
  temperatureC: number | null;
  status: TripStatus;
  dispatcherName: string;
  dispatchedAt: string;
  unloadingPointId: string;
  unloadingPointName: string;
  pumpId: string;
  pumpName: string;
  zone: UnloadingZone | '';
  receiverName: string;
  arrivedAt: string | null;
  completedAt: string | null;
  hasDriverContact: boolean;
  notes: string;
  updatedAt: string;
}

export interface MixerRecord {
  tmId: string;
  tmNumber: string;
  status: MixerStatus;
  activeTripId: string;
  lastPlantId: string;
  lastPointId: string;
  totalTrips: number;
  totalVolumeM3: number;
  updatedAt: string;
}

export interface LiveAppState {
  config: ProjectConfig;
  trips: TripRecord[];
  mixers: MixerRecord[];
}

export type ActiveTab = 'control-tower' | 'dispatch' | 'ack' | 'unload' | 'fleet';
