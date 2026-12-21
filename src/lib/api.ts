import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  startAfter,
  Timestamp,
  where,
  writeBatch,
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  DEFAULT_CAMPAIGN_CONFIG,
  formatTmNumber,
  generateTripCode,
  getPlantById,
  getPointById,
  getPumpById,
  MAX_TM_QUANTITY_M3,
  MIN_TM_QUANTITY_M3,
  normalizeTmId,
  RMX_PLANTS,
  UNLOADING_POINTS,
  UNLOADING_PUMPS,
} from '../constants/stations';
import type {
  LiveAppState,
  MixerRecord,
  MixerStatus,
  ProjectConfig,
  TripRecord,
  TripStatus,
  UnloadingZone,
} from '../types/domain';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  clearSyncCache,
  deleteTripDeltas,
  loadSyncCache,
  persistMixerDeltas,
  persistTripDeltas,
} from './syncCache';

const CONFIG_COLLECTION = 'projectConfig';
const CONFIG_DOC_ID = 'pour_campaign';
const TRIPS_COLLECTION = 'trips';
const MIXERS_COLLECTION = 'mixers';
const CACHE_SCOPE_ID = firebaseConfig.firestoreDatabaseId || firebaseConfig.projectId || 'default';
const TRIP_PAGE_SIZE = 1000;
const MIXER_PAGE_SIZE = 500;
const SYNC_OVERLAP_MS = 15_000;
const TRIP_TAIL_ROLLOVER = 850;
const MIXER_TAIL_ROLLOVER = 420;

function getOrCreateDeviceActorId(): string {
  try {
    const existing = window.localStorage.getItem('mixflow_device_id');
    if (existing && /^[a-zA-Z0-9_-]{4,64}$/.test(existing)) {
      return existing;
    }
    const generated = `op_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    window.localStorage.setItem('mixflow_device_id', generated);
    return generated;
  } catch {
    return 'field_operator';
  }
}

function tsToIso(value: unknown, fallbackIso: string | null = null): string | null {
  if (!value) return fallbackIso;
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'object' && value !== null && 'toDate' in value) {
    const fn = (value as { toDate?: () => Date }).toDate;
    if (typeof fn === 'function') {
      return fn.call(value).toISOString();
    }
  }
  if (typeof value === 'string') return value;
  return fallbackIso;
}

function mapConfigDoc(data: DocumentData | undefined): ProjectConfig {
  if (!data) {
    return {
      ...DEFAULT_CAMPAIGN_CONFIG,
      pinProtected: false,
      updatedAt: null,
    };
  }
  return {
    projectName:
      typeof data.projectName === 'string' && data.projectName.trim()
        ? data.projectName
        : DEFAULT_CAMPAIGN_CONFIG.projectName,
    targetVolumeM3:
      typeof data.targetVolumeM3 === 'number'
        ? data.targetVolumeM3
        : DEFAULT_CAMPAIGN_CONFIG.targetVolumeM3,
    warningMinutes:
      typeof data.warningMinutes === 'number'
        ? data.warningMinutes
        : DEFAULT_CAMPAIGN_CONFIG.warningMinutes,
    overdueMinutes:
      typeof data.overdueMinutes === 'number'
        ? data.overdueMinutes
        : DEFAULT_CAMPAIGN_CONFIG.overdueMinutes,
    pinProtected: false,
    shiftEpoch: typeof data.shiftEpoch === 'string' ? data.shiftEpoch : '',
    updatedAt: tsToIso(data.updatedAt, null),
  };
}

function normalizeZone(raw: unknown): UnloadingZone | '' {
  if (raw === 'SOUTH' || raw === 'EAST' || raw === 'NORTH') return raw;
  return '';
}

function mapTripDoc(id: string, data: DocumentData): TripRecord {
  const nowIso = new Date().toISOString();
  const status = (data.status as TripStatus) || 'IN_TRANSIT';
  const dispatchedAt = tsToIso(data.dispatchedAt, nowIso) ?? nowIso;
  const arrivedAt =
    status === 'IN_TRANSIT' ? null : tsToIso(data.arrivedAt, nowIso);
  const completedAt =
    status === 'COMPLETED' ? tsToIso(data.completedAt, nowIso) : null;
  const pumpId = String(data.pumpId || '');
  const pump = pumpId ? getPumpById(pumpId) : undefined;
  const pumpName = String(data.pumpName || pump?.name || '');
  const zone = normalizeZone(data.zone) || (pump ? pump.zone : '');

  return {
    id,
    tripCode: String(data.tripCode || id),
    tmId: String(data.tmId || ''),
    tmNumber: String(data.tmNumber || ''),
    plantId: String(data.plantId || ''),
    plantName: String(data.plantName || ''),
    quantityM3: Number(data.quantityM3 || 0),
    batchNumber: typeof data.batchNumber === 'string' ? data.batchNumber : '',
    temperatureC:
      typeof data.temperatureC === 'number' && Number.isFinite(data.temperatureC)
        ? data.temperatureC
        : null,
    status,
    dispatcherName: String(data.dispatcherName || 'Plant Operator'),
    dispatchedAt,
    unloadingPointId: String(data.unloadingPointId || ''),
    unloadingPointName: String(data.unloadingPointName || ''),
    pumpId,
    pumpName,
    zone,
    receiverName: String(data.receiverName || ''),
    arrivedAt,
    completedAt,
    hasDriverContact: Boolean(data.hasDriverContact),
    notes: String(data.notes || ''),
    updatedAt: tsToIso(data.updatedAt, nowIso) ?? nowIso,
  };
}

function mapMixerDoc(id: string, data: DocumentData): MixerRecord {
  const nowIso = new Date().toISOString();
  return {
    tmId: String(data.tmId || id),
    tmNumber: String(data.tmNumber || id),
    status: (data.status as MixerStatus) || 'AVAILABLE',
    activeTripId: String(data.activeTripId || ''),
    lastPlantId: String(data.lastPlantId || ''),
    lastPointId: String(data.lastPointId || ''),
    totalTrips: Number(data.totalTrips || 0),
    totalVolumeM3: Number(data.totalVolumeM3 || 0),
    updatedAt: tsToIso(data.updatedAt, nowIso) ?? nowIso,
  };
}

function isFatalFirestoreError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code;
  const message = ((err as { message?: string }).message || '').toLowerCase();
  return (
    code === 'permission-denied' ||
    code === 'unauthenticated' ||
    code === 'resource-exhausted' ||
    message.includes('permission') ||
    message.includes('insufficient') ||
    message.includes('quota')
  );
}

function isContentionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code;
  return code === 'aborted' || code === 'failed-precondition';
}

export async function fetchInitialState(): Promise<LiveAppState> {
  let configData: DocumentData | undefined;
  const trips: TripRecord[] = [];
  let mixers: MixerRecord[] = [];

  try {
    const cfgSnap = await getDoc(doc(db, CONFIG_COLLECTION, CONFIG_DOC_ID));
    configData = cfgSnap.exists() ? cfgSnap.data() : undefined;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `${CONFIG_COLLECTION}/${CONFIG_DOC_ID}`);
  }

  try {
    let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;
    for (let page = 0; page < 20; page += 1) {
      const constraints: QueryConstraint[] = [orderBy('dispatchedAt', 'desc')];
      if (lastDoc) {
        constraints.push(startAfter(lastDoc));
      }
      constraints.push(limit(TRIP_PAGE_SIZE));
      const tripsSnap = await getDocs(query(collection(db, TRIPS_COLLECTION), ...constraints));
      for (const d of tripsSnap.docs) {
        trips.push(mapTripDoc(d.id, d.data()));
      }
      if (tripsSnap.size < TRIP_PAGE_SIZE) break;
      lastDoc = tripsSnap.docs[tripsSnap.docs.length - 1];
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, TRIPS_COLLECTION);
  }

  try {
    const mixersSnap = await getDocs(query(collection(db, MIXERS_COLLECTION), limit(MIXER_PAGE_SIZE)));
    mixers = mixersSnap.docs.map((d) => mapMixerDoc(d.id, d.data()));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, MIXERS_COLLECTION);
  }

  return {
    config: mapConfigDoc(configData),
    trips,
    mixers,
  };
}

function sortTripsDesc(tripMap: Map<string, TripRecord>): TripRecord[] {
  return Array.from(tripMap.values()).sort((a, b) =>
    b.dispatchedAt.localeCompare(a.dispatchedAt),
  );
}

const localTripRemovalListeners = new Set<(tripId: string) => void>();

export function subscribeLiveState(
  onUpdate: (state: Pick<LiveAppState, 'config' | 'trips'>) => void,
  onStatusChange?: (connected: boolean) => void,
  onError?: (error: Error) => void,
): () => void {
  let disposed = false;
  let retryAttempt = 0;
  let retryTimer: number | null = null;
  let rolloverTimer: number | null = null;
  let unsubConfig: (() => void) | null = null;
  let unsubTripsTail: (() => void) | null = null;

  let latestConfig: ProjectConfig = {
    ...DEFAULT_CAMPAIGN_CONFIG,
    pinProtected: false,
    shiftEpoch: '',
    updatedAt: null,
  };
  let knownShiftEpoch = '';
  let configLoaded = false;
  let tripsLoaded = false;
  let cacheInitialized = false;
  let catchupInFlight = false;
  let catchupRequested = false;

  const tripMap = new Map<string, TripRecord>();
  let tripWatermarkMs = 0;

  const cleanupTripTail = () => {
    if (rolloverTimer !== null) {
      window.clearTimeout(rolloverTimer);
      rolloverTimer = null;
    }
    if (unsubTripsTail) {
      try {
        unsubTripsTail();
      } catch {
        // ignore unsubscribe cleanup errors
      }
      unsubTripsTail = null;
    }
  };

  const cleanupAll = () => {
    cleanupTripTail();
    if (unsubConfig) {
      try {
        unsubConfig();
      } catch {
        // ignore unsubscribe cleanup errors
      }
      unsubConfig = null;
    }
  };

  const emitIfReady = () => {
    if (disposed) return;
    if (configLoaded && tripsLoaded) {
      retryAttempt = 0;
      onUpdate({
        config: latestConfig,
        trips: sortTripsDesc(tripMap),
      });
      onStatusChange?.(true);
    }
  };

  const handleStreamError = (err: unknown, op: OperationType, path: string) => {
    if (disposed) return;
    onStatusChange?.(false);

    if (isFatalFirestoreError(err)) {
      cleanupAll();
      try {
        handleFirestoreError(err, op, path);
      } catch (wrapped) {
        if (onError) {
          onError(wrapped as Error);
        } else {
          throw wrapped;
        }
      }
      return;
    }

    if (retryTimer === null) {
      const delayMs = Math.min(15_000, 2000 * Math.pow(2, retryAttempt));
      retryAttempt = Math.min(retryAttempt + 1, 4);
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        if (!unsubConfig) {
          attachConfigListener();
        }
        void syncTripsAndAttachTail(false);
      }, delayMs);
    }
  };

  const attachTripTailListener = () => {
    if (disposed) return;
    cleanupTripTail();

    let effectiveTailBaseMs = tripWatermarkMs;
    if (tripWatermarkMs > 0) {
      for (const t of tripMap.values()) {
        if (t.status === 'IN_TRANSIT') {
          const ms = Date.parse(t.updatedAt);
          if (!Number.isNaN(ms) && ms > 0 && ms < effectiveTailBaseMs) {
            effectiveTailBaseMs = ms;
          }
        }
      }
      const sixHoursBeforeWatermark = Math.max(0, tripWatermarkMs - 6 * 60 * 60_000);
      if (effectiveTailBaseMs < sixHoursBeforeWatermark) {
        effectiveTailBaseMs = sixHoursBeforeWatermark;
      }
    }

    const tailFromMs = effectiveTailBaseMs > 0 ? Math.max(0, effectiveTailBaseMs - SYNC_OVERLAP_MS) : 0;
    const tailQuery =
      tailFromMs > 0
        ? query(
            collection(db, TRIPS_COLLECTION),
            where('updatedAt', '>=', Timestamp.fromMillis(tailFromMs)),
            orderBy('updatedAt', 'asc'),
            limit(TRIP_PAGE_SIZE),
          )
        : query(
            collection(db, TRIPS_COLLECTION),
            orderBy('updatedAt', 'asc'),
            limit(TRIP_PAGE_SIZE),
          );

    unsubTripsTail = onSnapshot(
      tailQuery,
      (snap) => {
        if (disposed) return;
        const changedTrips: TripRecord[] = [];
        const removedTripIds: string[] = [];
        let maxConfirmedMs = tripWatermarkMs;

        for (const change of snap.docChanges()) {
          if (change.type === 'added' || change.type === 'modified') {
            const data = change.doc.data();
            const rec = mapTripDoc(change.doc.id, data);
            tripMap.set(change.doc.id, rec);
            changedTrips.push(rec);
            if (!change.doc.metadata.hasPendingWrites && data.updatedAt instanceof Timestamp) {
              const ms = data.updatedAt.toMillis();
              if (ms > maxConfirmedMs) maxConfirmedMs = ms;
            }
          } else if (change.type === 'removed') {
            if (tripMap.delete(change.doc.id)) {
              removedTripIds.push(change.doc.id);
            }
          }
        }

        if (maxConfirmedMs > tripWatermarkMs) {
          tripWatermarkMs = maxConfirmedMs;
        }
        if (changedTrips.length > 0) {
          void persistTripDeltas(CACHE_SCOPE_ID, changedTrips, {
            shiftEpoch: knownShiftEpoch,
            tripWatermarkMs,
          });
        }
        if (removedTripIds.length > 0) {
          void deleteTripDeltas(CACHE_SCOPE_ID, removedTripIds);
        }

        tripsLoaded = true;
        emitIfReady();

        if (snap.size >= TRIP_TAIL_ROLLOVER && maxConfirmedMs > tailFromMs + SYNC_OVERLAP_MS) {
          if (rolloverTimer === null) {
            rolloverTimer = window.setTimeout(() => {
              rolloverTimer = null;
              attachTripTailListener();
            }, 250);
          }
        }
      },
      (error) => {
        handleStreamError(error, OperationType.LIST, TRIPS_COLLECTION);
      },
    );
  };

  const syncTripsAndAttachTail = async (forceReset: boolean) => {
    if (disposed) return;
    if (catchupInFlight) {
      catchupRequested = true;
      return;
    }
    catchupInFlight = true;

    try {
      cleanupTripTail();

      let cachedInTransitIds: string[] = [];

      if (forceReset) {
        tripMap.clear();
        tripWatermarkMs = 0;
        tripsLoaded = false;
        await clearSyncCache(CACHE_SCOPE_ID, knownShiftEpoch);
      } else if (!cacheInitialized) {
        cacheInitialized = true;
        const cached = await loadSyncCache(CACHE_SCOPE_ID);
        if (disposed) return;

        if (knownShiftEpoch && cached.meta.shiftEpoch !== knownShiftEpoch) {
          await clearSyncCache(CACHE_SCOPE_ID, knownShiftEpoch);
        } else if (cached.trips.length > 0) {
          const probeSnap = await getDocs(query(collection(db, TRIPS_COLLECTION), limit(1)));
          if (disposed) return;
          if (probeSnap.empty) {
            await clearSyncCache(CACHE_SCOPE_ID, knownShiftEpoch);
          } else {
            for (const t of cached.trips) {
              tripMap.set(t.id, t);
            }
            cachedInTransitIds = cached.trips
              .filter((t) => t.status === 'IN_TRANSIT')
              .map((t) => t.id);
            tripWatermarkMs = cached.meta.tripWatermarkMs;
            tripsLoaded = true;
            emitIfReady();
          }
        }
      }

      const sinceMs = tripWatermarkMs > 0 ? Math.max(0, tripWatermarkMs - SYNC_OVERLAP_MS) : 0;
      let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;
      let maxConfirmedMs = tripWatermarkMs;
      const caughtUpTrips: TripRecord[] = [];
      const caughtUpIds = new Set<string>();

      for (let page = 0; page < 20; page += 1) {
        const constraints: QueryConstraint[] = [];
        if (sinceMs > 0) {
          constraints.push(where('updatedAt', '>=', Timestamp.fromMillis(sinceMs)));
        }
        constraints.push(orderBy('updatedAt', 'asc'));
        if (lastDoc) {
          constraints.push(startAfter(lastDoc));
        }
        constraints.push(limit(TRIP_PAGE_SIZE));

        const snap = await getDocs(query(collection(db, TRIPS_COLLECTION), ...constraints));
        if (disposed) return;

        for (const d of snap.docs) {
          const data = d.data();
          const rec = mapTripDoc(d.id, data);
          tripMap.set(d.id, rec);
          caughtUpTrips.push(rec);
          caughtUpIds.add(d.id);
          if (data.updatedAt instanceof Timestamp) {
            const ms = data.updatedAt.toMillis();
            if (ms > maxConfirmedMs) maxConfirmedMs = ms;
          }
        }

        if (snap.size < TRIP_PAGE_SIZE) {
          break;
        }
        lastDoc = snap.docs[snap.docs.length - 1];
      }

      if (cachedInTransitIds.length > 0) {
        const unresolvedInTransit = cachedInTransitIds.filter((id) => !caughtUpIds.has(id));
        if (unresolvedInTransit.length > 0) {
          const activeInTransitSnap = await getDocs(
            query(
              collection(db, TRIPS_COLLECTION),
              where('status', '==', 'IN_TRANSIT'),
              limit(TRIP_PAGE_SIZE),
            ),
          );
          if (disposed) return;
          const liveInTransitIds = new Set(activeInTransitSnap.docs.map((d) => d.id));
          const staleDeletedIds = unresolvedInTransit.filter((id) => !liveInTransitIds.has(id));
          if (staleDeletedIds.length > 0) {
            for (const id of staleDeletedIds) {
              tripMap.delete(id);
            }
            await deleteTripDeltas(CACHE_SCOPE_ID, staleDeletedIds);
          }
        }
      }

      if (maxConfirmedMs > tripWatermarkMs) {
        tripWatermarkMs = maxConfirmedMs;
      }
      if (caughtUpTrips.length > 0 || forceReset) {
        await persistTripDeltas(CACHE_SCOPE_ID, caughtUpTrips, {
          shiftEpoch: knownShiftEpoch,
          tripWatermarkMs,
        });
      }

      tripsLoaded = true;
      emitIfReady();
      attachTripTailListener();
    } catch (error) {
      handleStreamError(error, OperationType.LIST, TRIPS_COLLECTION);
    } finally {
      catchupInFlight = false;
      if (catchupRequested && !disposed) {
        catchupRequested = false;
        void syncTripsAndAttachTail(false);
      }
    }
  };

  const attachConfigListener = () => {
    if (disposed) return;
    if (unsubConfig) {
      try {
        unsubConfig();
      } catch {
        // ignore cleanup error
      }
      unsubConfig = null;
    }

    unsubConfig = onSnapshot(
      doc(db, CONFIG_COLLECTION, CONFIG_DOC_ID),
      (snap) => {
        if (disposed) return;
        const mapped = mapConfigDoc(snap.exists() ? snap.data() : undefined);
        const nextEpoch = mapped.shiftEpoch || '';
        const epochChanged =
          configLoaded && nextEpoch !== '' && nextEpoch !== knownShiftEpoch;

        latestConfig = mapped;
        if (nextEpoch) {
          knownShiftEpoch = nextEpoch;
        }

        const firstConfigLoad = !configLoaded;
        configLoaded = true;

        if (epochChanged) {
          void syncTripsAndAttachTail(true);
        } else if (firstConfigLoad) {
          void syncTripsAndAttachTail(false);
        } else {
          emitIfReady();
        }
      },
      (error) => {
        handleStreamError(error, OperationType.GET, `${CONFIG_COLLECTION}/${CONFIG_DOC_ID}`);
      },
    );
  };

  const handleLocalTripRemoved = (removedId: string) => {
    if (disposed) return;
    if (tripMap.delete(removedId)) {
      emitIfReady();
    }
  };
  localTripRemovalListeners.add(handleLocalTripRemoved);

  attachConfigListener();

  return () => {
    disposed = true;
    localTripRemovalListeners.delete(handleLocalTripRemoved);
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
    cleanupAll();
  };
}

export function subscribeLiveMixers(
  shiftEpoch: string,
  onUpdate: (mixers: MixerRecord[]) => void,
  onError?: (error: Error) => void,
): () => void {
  let disposed = false;
  let retryAttempt = 0;
  let retryTimer: number | null = null;
  let rolloverTimer: number | null = null;
  let unsubMixersTail: (() => void) | null = null;

  const mixerMap = new Map<string, MixerRecord>();
  let mixerWatermarkMs = 0;

  const cleanupTail = () => {
    if (rolloverTimer !== null) {
      window.clearTimeout(rolloverTimer);
      rolloverTimer = null;
    }
    if (unsubMixersTail) {
      try {
        unsubMixersTail();
      } catch {
        // ignore cleanup error
      }
      unsubMixersTail = null;
    }
  };

  const emitMixers = () => {
    if (disposed) return;
    retryAttempt = 0;
    onUpdate(Array.from(mixerMap.values()));
  };

  const handleMixerError = (err: unknown) => {
    if (disposed) return;
    if (isFatalFirestoreError(err)) {
      cleanupTail();
      try {
        handleFirestoreError(err, OperationType.LIST, MIXERS_COLLECTION);
      } catch (wrapped) {
        if (onError) onError(wrapped as Error);
      }
      return;
    }

    if (retryTimer === null) {
      const delayMs = Math.min(15_000, 2000 * Math.pow(2, retryAttempt));
      retryAttempt = Math.min(retryAttempt + 1, 4);
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        void startSync();
      }, delayMs);
    }
  };

  const attachMixerTail = () => {
    if (disposed) return;
    cleanupTail();

    const tailFromMs = mixerWatermarkMs > 0 ? Math.max(0, mixerWatermarkMs - SYNC_OVERLAP_MS) : 0;
    const tailQuery =
      tailFromMs > 0
        ? query(
            collection(db, MIXERS_COLLECTION),
            where('updatedAt', '>=', Timestamp.fromMillis(tailFromMs)),
            orderBy('updatedAt', 'asc'),
            limit(MIXER_PAGE_SIZE),
          )
        : query(
            collection(db, MIXERS_COLLECTION),
            orderBy('updatedAt', 'asc'),
            limit(MIXER_PAGE_SIZE),
          );

    unsubMixersTail = onSnapshot(
      tailQuery,
      (snap) => {
        if (disposed) return;
        const changedMixers: MixerRecord[] = [];
        let maxConfirmedMs = mixerWatermarkMs;

        for (const change of snap.docChanges()) {
          if (change.type === 'added' || change.type === 'modified') {
            const data = change.doc.data();
            const rec = mapMixerDoc(change.doc.id, data);
            mixerMap.set(change.doc.id, rec);
            changedMixers.push(rec);
            if (!change.doc.metadata.hasPendingWrites && data.updatedAt instanceof Timestamp) {
              const ms = data.updatedAt.toMillis();
              if (ms > maxConfirmedMs) maxConfirmedMs = ms;
            }
          }
        }

        if (maxConfirmedMs > mixerWatermarkMs) {
          mixerWatermarkMs = maxConfirmedMs;
        }
        if (changedMixers.length > 0) {
          void persistMixerDeltas(CACHE_SCOPE_ID, changedMixers, { mixerWatermarkMs });
          emitMixers();
        } else if (mixerMap.size === 0 && snap.empty) {
          emitMixers();
        }

        if (snap.size >= MIXER_TAIL_ROLLOVER && maxConfirmedMs > tailFromMs + SYNC_OVERLAP_MS) {
          if (rolloverTimer === null) {
            rolloverTimer = window.setTimeout(() => {
              rolloverTimer = null;
              attachMixerTail();
            }, 250);
          }
        }
      },
      (error) => {
        handleMixerError(error);
      },
    );
  };

  const startSync = async () => {
    if (disposed) return;
    try {
      const cached = await loadSyncCache(CACHE_SCOPE_ID);
      if (disposed) return;

      if (shiftEpoch && cached.meta.shiftEpoch !== shiftEpoch) {
        await clearSyncCache(CACHE_SCOPE_ID, shiftEpoch);
      } else if (cached.mixers.length > 0) {
        const probeSnap = await getDocs(query(collection(db, MIXERS_COLLECTION), limit(1)));
        if (disposed) return;
        if (probeSnap.empty) {
          await clearSyncCache(CACHE_SCOPE_ID, shiftEpoch);
        } else {
          for (const m of cached.mixers) {
            mixerMap.set(m.tmId, m);
          }
          mixerWatermarkMs = cached.meta.mixerWatermarkMs;
          emitMixers();
        }
      }

      const sinceMs = mixerWatermarkMs > 0 ? Math.max(0, mixerWatermarkMs - SYNC_OVERLAP_MS) : 0;
      const deltaSnap = await getDocs(
        sinceMs > 0
          ? query(
              collection(db, MIXERS_COLLECTION),
              where('updatedAt', '>=', Timestamp.fromMillis(sinceMs)),
              orderBy('updatedAt', 'asc'),
              limit(MIXER_PAGE_SIZE),
            )
          : query(
              collection(db, MIXERS_COLLECTION),
              orderBy('updatedAt', 'asc'),
              limit(MIXER_PAGE_SIZE),
            ),
      );
      if (disposed) return;

      const caughtUp: MixerRecord[] = [];
      let maxConfirmedMs = mixerWatermarkMs;
      for (const d of deltaSnap.docs) {
        const data = d.data();
        const rec = mapMixerDoc(d.id, data);
        mixerMap.set(d.id, rec);
        caughtUp.push(rec);
        if (data.updatedAt instanceof Timestamp) {
          const ms = data.updatedAt.toMillis();
          if (ms > maxConfirmedMs) maxConfirmedMs = ms;
        }
      }

      if (maxConfirmedMs > mixerWatermarkMs) {
        mixerWatermarkMs = maxConfirmedMs;
      }
      if (caughtUp.length > 0) {
        await persistMixerDeltas(CACHE_SCOPE_ID, caughtUp, { mixerWatermarkMs });
      }
      emitMixers();
      attachMixerTail();
    } catch (error) {
      handleMixerError(error);
    }
  };

  void startSync();

  return () => {
    disposed = true;
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
    cleanupTail();
  };
}

export interface DispatchPayload {
  tmNumber: string;
  quantityM3: number;
  batchNumber: string;
  temperatureC: number;
  plantId: string;
  dispatcherName: string;
  driverMobile: string;
  notes: string;
}

export async function dispatchTransitMixer(
  payload: DispatchPayload,
): Promise<{ trip: TripRecord; state?: LiveAppState }> {
  const tmId = normalizeTmId(payload.tmNumber);
  const tmNumber = formatTmNumber(payload.tmNumber);
  const quantityM3 = Number(payload.quantityM3);
  const batchNumber = String(payload.batchNumber || '').trim().slice(0, 40);
  const temperatureC = Number(payload.temperatureC);
  const plant = getPlantById(payload.plantId);
  const dispatcherName =
    String(payload.dispatcherName || 'Plant Operator').trim().slice(0, 80) || 'Plant Operator';
  const driverMobile = String(payload.driverMobile || '').trim();
  const notes = String(payload.notes || '').trim().slice(0, 200);

  if (tmId.length < 2 || tmId.length > 24 || tmNumber.length < 2) {
    throw new Error('Enter a valid TM registration number (2–24 characters).');
  }
  if (!Number.isFinite(quantityM3) || quantityM3 < MIN_TM_QUANTITY_M3 || quantityM3 > MAX_TM_QUANTITY_M3) {
    throw new Error(`Quantity must be between ${MIN_TM_QUANTITY_M3.toFixed(1)} and ${MAX_TM_QUANTITY_M3.toFixed(1)} m³.`);
  }
  if (batchNumber.length < 1 || batchNumber.length > 40) {
    throw new Error('Batch number is mandatory (1–40 characters).');
  }
  if (!Number.isFinite(temperatureC) || temperatureC < 5 || temperatureC > 60) {
    throw new Error('Concrete temperature is mandatory (5.0 – 60.0 °C).');
  }
  if (!plant) {
    throw new Error('Selected RMX plant is invalid.');
  }
  if (
    driverMobile.length > 0 &&
    (driverMobile.length < 5 || driverMobile.length > 24 || !/^[0-9+\-\s()]+$/.test(driverMobile))
  ) {
    throw new Error('Driver mobile number must be 5–24 digits.');
  }

  const tripCode = generateTripCode();
  const actorUid = getOrCreateDeviceActorId();
  const tripRef = doc(db, TRIPS_COLLECTION, tripCode);
  const mixerRef = doc(db, MIXERS_COLLECTION, tmId);
  const contactRef = doc(db, TRIPS_COLLECTION, tripCode, 'contact', 'driver');
  const cleanQty = Number(quantityM3.toFixed(2));
  const cleanTemp = Number(temperatureC.toFixed(1));
  const hasDriverContact = driverMobile.length > 0;
  const nowIso = new Date().toISOString();

  try {
    await runTransaction(db, async (tx) => {
      const [mixerSnap, existingTripSnap] = await Promise.all([
        tx.get(mixerRef),
        tx.get(tripRef),
      ]);
      if (existingTripSnap.exists()) {
        throw new Error('Generated Trip ID collided during concurrent dispatch. Tap DISPATCH TM again.');
      }
      if (mixerSnap.exists()) {
        const existingMixer = mixerSnap.data();
        if (existingMixer.status !== 'AVAILABLE') {
          let stillActive = false;
          if (typeof existingMixer.activeTripId === 'string' && existingMixer.activeTripId.length > 0) {
            const activeTripSnap = await tx.get(
              doc(db, TRIPS_COLLECTION, existingMixer.activeTripId),
            );
            stillActive =
              activeTripSnap.exists() && activeTripSnap.data().status !== 'COMPLETED';
          }
          if (stillActive) {
            throw new Error(
              `${existingMixer.tmNumber} is currently ${
                existingMixer.status === 'IN_TRANSIT' ? 'IN TRANSIT' : 'UNLOADING ON SITE'
              } (Trip ${existingMixer.activeTripId}). Complete unloading before dispatching again.`,
            );
          }
        }
        tx.update(mixerRef, {
          tmNumber,
          status: 'IN_TRANSIT',
          activeTripId: tripCode,
          lastPlantId: plant.id,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(mixerRef, {
          tmId,
          tmNumber,
          status: 'IN_TRANSIT',
          activeTripId: tripCode,
          lastPlantId: plant.id,
          lastPointId: '',
          totalTrips: 0,
          totalVolumeM3: 0,
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(tripRef, {
        tripCode,
        tmId,
        tmNumber,
        plantId: plant.id,
        plantName: plant.name,
        quantityM3: cleanQty,
        batchNumber,
        temperatureC: cleanTemp,
        status: 'IN_TRANSIT',
        dispatcherUid: actorUid,
        dispatcherName,
        dispatchedAt: serverTimestamp(),
        unloadingPointId: '',
        unloadingPointName: '',
        pumpId: '',
        pumpName: '',
        zone: '',
        receiverUid: '',
        receiverName: '',
        arrivedAt: null,
        completedAt: null,
        hasDriverContact,
        notes,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (hasDriverContact) {
        tx.set(contactRef, {
          tripId: tripCode,
          dispatcherUid: actorUid,
          driverMobile,
          createdAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    if (isFatalFirestoreError(error)) {
      handleFirestoreError(error, OperationType.WRITE, `${TRIPS_COLLECTION}/${tripCode}`);
    }
    if (isContentionError(error)) {
      throw new Error('Another operator updated this mixer at the same moment. Live status synced — please retry if needed.');
    }
    throw error;
  }

  return {
    trip: {
      id: tripCode,
      tripCode,
      tmId,
      tmNumber,
      plantId: plant.id,
      plantName: plant.name,
      quantityM3: cleanQty,
      batchNumber,
      temperatureC: cleanTemp,
      status: 'IN_TRANSIT',
      dispatcherName,
      dispatchedAt: nowIso,
      unloadingPointId: '',
      unloadingPointName: '',
      pumpId: '',
      pumpName: '',
      zone: '',
      receiverName: '',
      arrivedAt: null,
      completedAt: null,
      hasDriverContact,
      notes,
      updatedAt: nowIso,
    },
  };
}

export interface UpdateDispatchedTripPayload {
  tripId: string;
  tmNumber: string;
  plantId: string;
  quantityM3: number;
  batchNumber: string;
  temperatureC: number;
  notes: string;
}

export async function updateDispatchedTrip(
  payload: UpdateDispatchedTripPayload,
): Promise<{ trip: TripRecord }> {
  const newTmId = normalizeTmId(payload.tmNumber);
  const newTmNumber = formatTmNumber(payload.tmNumber);
  const quantityM3 = Number(payload.quantityM3);
  const batchNumber = String(payload.batchNumber || '').trim().slice(0, 40);
  const temperatureC = Number(payload.temperatureC);
  const plant = getPlantById(payload.plantId);
  const notes = String(payload.notes || '').trim().slice(0, 200);

  if (newTmId.length < 2 || newTmId.length > 24 || newTmNumber.length < 2) {
    throw new Error('Enter a valid TM registration number (2–24 characters).');
  }
  if (!Number.isFinite(quantityM3) || quantityM3 < MIN_TM_QUANTITY_M3 || quantityM3 > MAX_TM_QUANTITY_M3) {
    throw new Error(`Quantity must be between ${MIN_TM_QUANTITY_M3.toFixed(1)} and ${MAX_TM_QUANTITY_M3.toFixed(1)} m³.`);
  }
  if (batchNumber.length < 1 || batchNumber.length > 40) {
    throw new Error('Batch number is mandatory (1–40 characters).');
  }
  if (!Number.isFinite(temperatureC) || temperatureC < 5 || temperatureC > 60) {
    throw new Error('Concrete temperature is mandatory (5.0 – 60.0 °C).');
  }
  if (!plant) {
    throw new Error('Selected RMX plant is invalid.');
  }

  const tripRef = doc(db, TRIPS_COLLECTION, payload.tripId);
  const cleanQty = Number(quantityM3.toFixed(2));
  const cleanTemp = Number(temperatureC.toFixed(1));
  const nowIso = new Date().toISOString();
  let updatedTrip: TripRecord | null = null;

  try {
    await runTransaction(db, async (tx) => {
      const tripSnap = await tx.get(tripRef);
      if (!tripSnap.exists()) {
        throw new Error('Trip not found.');
      }
      const tripData = tripSnap.data();
      if (tripData.status === 'COMPLETED') {
        throw new Error('Completed trips cannot be edited after unloading closes.');
      }

      const oldTmId = String(tripData.tmId || '');
      const oldMixerRef = doc(db, MIXERS_COLLECTION, oldTmId);
      const newMixerRef = doc(db, MIXERS_COLLECTION, newTmId);

      if (newTmId === oldTmId) {
        const oldMixerSnap = await tx.get(oldMixerRef);
        if (oldMixerSnap.exists()) {
          tx.update(oldMixerRef, {
            tmNumber: newTmNumber,
            lastPlantId: plant.id,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(oldMixerRef, {
            tmId: oldTmId,
            tmNumber: newTmNumber,
            status: tripData.status,
            activeTripId: payload.tripId,
            lastPlantId: plant.id,
            lastPointId: String(tripData.unloadingPointId || ''),
            totalTrips: 0,
            totalVolumeM3: 0,
            updatedAt: serverTimestamp(),
          });
        }
      } else {
        const [oldMixerSnap, newMixerSnap] = await Promise.all([
          tx.get(oldMixerRef),
          tx.get(newMixerRef),
        ]);

        if (newMixerSnap.exists()) {
          const nmData = newMixerSnap.data();
          if (nmData.status !== 'AVAILABLE') {
            throw new Error(
              `${nmData.tmNumber} is currently ${
                nmData.status === 'IN_TRANSIT' ? 'IN TRANSIT' : 'UNLOADING ON SITE'
              } (Trip ${nmData.activeTripId}). Choose an available TM.`,
            );
          }
          tx.update(newMixerRef, {
            tmNumber: newTmNumber,
            status: tripData.status,
            activeTripId: payload.tripId,
            lastPlantId: plant.id,
            lastPointId: String(tripData.unloadingPointId || nmData.lastPointId || ''),
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(newMixerRef, {
            tmId: newTmId,
            tmNumber: newTmNumber,
            status: tripData.status,
            activeTripId: payload.tripId,
            lastPlantId: plant.id,
            lastPointId: String(tripData.unloadingPointId || ''),
            totalTrips: 0,
            totalVolumeM3: 0,
            updatedAt: serverTimestamp(),
          });
        }

        if (oldMixerSnap.exists() && oldMixerSnap.data().activeTripId === payload.tripId) {
          tx.update(oldMixerRef, {
            status: 'AVAILABLE',
            activeTripId: '',
            updatedAt: serverTimestamp(),
          });
        }
      }

      tx.update(tripRef, {
        tmId: newTmId,
        tmNumber: newTmNumber,
        plantId: plant.id,
        plantName: plant.name,
        quantityM3: cleanQty,
        batchNumber,
        temperatureC: cleanTemp,
        notes,
        updatedAt: serverTimestamp(),
      });

      updatedTrip = {
        ...mapTripDoc(tripSnap.id, tripData),
        tmId: newTmId,
        tmNumber: newTmNumber,
        plantId: plant.id,
        plantName: plant.name,
        quantityM3: cleanQty,
        batchNumber,
        temperatureC: cleanTemp,
        notes,
        updatedAt: nowIso,
      };
    });
  } catch (error) {
    if (isFatalFirestoreError(error)) {
      handleFirestoreError(error, OperationType.UPDATE, `${TRIPS_COLLECTION}/${payload.tripId}`);
    }
    if (isContentionError(error)) {
      throw new Error('Another operator updated this trip simultaneously. Live status synced — please try again.');
    }
    throw error;
  }

  if (!updatedTrip) {
    throw new Error('Failed to update dispatched trip.');
  }

  return { trip: updatedTrip };
}

export async function acknowledgeArrival(params: {
  tripId: string;
  pointId: string;
  pumpId: string;
  receiverName: string;
}): Promise<{ trip: TripRecord; state?: LiveAppState }> {
  const point = getPointById(params.pointId);
  if (!point) {
    throw new Error('Selected unloading point is invalid.');
  }
  const pump = getPumpById(params.pumpId);
  if (!pump) {
    throw new Error('Please select a valid pump (PUMP 1–11) for unloading.');
  }

  const receiverName =
    String(params.receiverName || 'Site Receiver').trim().slice(0, 80) || 'Site Receiver';
  const actorUid = getOrCreateDeviceActorId();
  const tripRef = doc(db, TRIPS_COLLECTION, params.tripId);
  const nowIso = new Date().toISOString();
  let updatedTrip: TripRecord | null = null;

  try {
    await runTransaction(db, async (tx) => {
      const tripSnap = await tx.get(tripRef);
      if (!tripSnap.exists()) {
        throw new Error('Trip not found.');
      }
      const tripData = tripSnap.data();
      if (tripData.status !== 'IN_TRANSIT') {
        throw new Error(`Trip ${tripData.tripCode} is already ${tripData.status}.`);
      }

      const mixerRef = doc(db, MIXERS_COLLECTION, String(tripData.tmId));
      const mixerSnap = await tx.get(mixerRef);
      if (!mixerSnap.exists()) {
        throw new Error('Associated mixer lock record not found.');
      }

      tx.update(tripRef, {
        status: 'ARRIVED',
        unloadingPointId: point.id,
        unloadingPointName: point.name,
        pumpId: pump.id,
        pumpName: pump.name,
        zone: pump.zone,
        receiverUid: actorUid,
        receiverName,
        arrivedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.update(mixerRef, {
        status: 'ARRIVED',
        lastPointId: point.id,
        updatedAt: serverTimestamp(),
      });

      updatedTrip = {
        ...mapTripDoc(tripSnap.id, tripData),
        status: 'ARRIVED',
        unloadingPointId: point.id,
        unloadingPointName: point.name,
        pumpId: pump.id,
        pumpName: pump.name,
        zone: pump.zone,
        receiverName,
        arrivedAt: nowIso,
        updatedAt: nowIso,
      };
    });
  } catch (error) {
    if (isFatalFirestoreError(error)) {
      handleFirestoreError(error, OperationType.UPDATE, `${TRIPS_COLLECTION}/${params.tripId}`);
    }
    if (isContentionError(error)) {
      throw new Error('Another operator just updated this arrival. Live status synced.');
    }
    throw error;
  }

  if (!updatedTrip) {
    throw new Error('Failed to acknowledge arrival.');
  }

  return { trip: updatedTrip };
}

export async function updateTripPump(
  tripId: string,
  pumpId: string,
): Promise<{ trip: TripRecord }> {
  const pump = getPumpById(pumpId);
  if (!pump) {
    throw new Error('Please select a valid pump (PUMP 1–11).');
  }
  const tripRef = doc(db, TRIPS_COLLECTION, tripId);
  const nowIso = new Date().toISOString();
  let updatedTrip: TripRecord | null = null;

  try {
    await runTransaction(db, async (tx) => {
      const tripSnap = await tx.get(tripRef);
      if (!tripSnap.exists()) {
        throw new Error('Trip not found.');
      }
      const tripData = tripSnap.data();
      if (tripData.status !== 'ARRIVED') {
        throw new Error('Only mixers currently unloading on site can switch pumps.');
      }

      tx.update(tripRef, {
        pumpId: pump.id,
        pumpName: pump.name,
        zone: pump.zone,
        updatedAt: serverTimestamp(),
      });

      updatedTrip = {
        ...mapTripDoc(tripSnap.id, tripData),
        pumpId: pump.id,
        pumpName: pump.name,
        zone: pump.zone,
        updatedAt: nowIso,
      };
    });
  } catch (error) {
    if (isFatalFirestoreError(error)) {
      handleFirestoreError(error, OperationType.UPDATE, `${TRIPS_COLLECTION}/${tripId}`);
    }
    if (isContentionError(error)) {
      throw new Error('Another operator updated this mixer. Live status synced.');
    }
    throw error;
  }

  if (!updatedTrip) {
    throw new Error('Failed to update unloading pump.');
  }

  return { trip: updatedTrip };
}

export async function completeUnloading(
  tripId: string,
  pumpId?: string,
): Promise<{ trip: TripRecord; state?: LiveAppState }> {
  const selectedPump = pumpId ? getPumpById(pumpId) : undefined;
  if (pumpId && !selectedPump) {
    throw new Error('Selected unloading pump is invalid.');
  }

  const tripRef = doc(db, TRIPS_COLLECTION, tripId);
  const nowIso = new Date().toISOString();
  let updatedTrip: TripRecord | null = null;

  try {
    await runTransaction(db, async (tx) => {
      const tripSnap = await tx.get(tripRef);
      if (!tripSnap.exists()) {
        throw new Error('Trip not found.');
      }
      const tripData = tripSnap.data();
      if (tripData.status !== 'ARRIVED') {
        throw new Error('Only ARRIVED mixers can be marked as unloading completed.');
      }

      const mixerRef = doc(db, MIXERS_COLLECTION, String(tripData.tmId));
      const mixerSnap = await tx.get(mixerRef);
      if (!mixerSnap.exists()) {
        throw new Error('Associated mixer lock record not found.');
      }
      const mixerData = mixerSnap.data();
      const nextTrips = Number(mixerData.totalTrips || 0) + 1;
      const nextVol = Number((Number(mixerData.totalVolumeM3 || 0) + Number(tripData.quantityM3 || 0)).toFixed(2));

      const tripUpdate: Record<string, unknown> = {
        status: 'COMPLETED',
        completedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (selectedPump) {
        tripUpdate.pumpId = selectedPump.id;
        tripUpdate.pumpName = selectedPump.name;
        tripUpdate.zone = selectedPump.zone;
      }

      tx.update(tripRef, tripUpdate);

      tx.update(mixerRef, {
        status: 'AVAILABLE',
        activeTripId: '',
        totalTrips: nextTrips,
        totalVolumeM3: nextVol,
        updatedAt: serverTimestamp(),
      });

      const baseTrip = mapTripDoc(tripSnap.id, tripData);
      updatedTrip = {
        ...baseTrip,
        status: 'COMPLETED',
        pumpId: selectedPump ? selectedPump.id : baseTrip.pumpId,
        pumpName: selectedPump ? selectedPump.name : baseTrip.pumpName,
        zone: selectedPump ? selectedPump.zone : baseTrip.zone,
        completedAt: nowIso,
        updatedAt: nowIso,
      };
    });
  } catch (error) {
    if (isFatalFirestoreError(error)) {
      handleFirestoreError(error, OperationType.UPDATE, `${TRIPS_COLLECTION}/${tripId}`);
    }
    if (isContentionError(error)) {
      throw new Error('Another operator just closed this trip. Live status synced.');
    }
    throw error;
  }

  if (!updatedTrip) {
    throw new Error('Failed to complete unloading.');
  }

  return { trip: updatedTrip };
}



export async function fetchDriverContact(tripId: string): Promise<string | null> {
  const path = `${TRIPS_COLLECTION}/${tripId}/contact/driver`;
  try {
    const snap = await getDoc(doc(db, TRIPS_COLLECTION, tripId, 'contact', 'driver'));
    if (!snap.exists()) return null;
    const val = snap.data().driverMobile;
    return typeof val === 'string' ? val : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function updateProjectConfig(params: {
  projectName: string;
  targetVolumeM3: number;
  warningMinutes: number;
  overdueMinutes: number;
}): Promise<{ config: ProjectConfig; state?: LiveAppState }> {
  const projectName = String(params.projectName || '').trim().slice(0, 100);
  const targetVolumeM3 = Number(params.targetVolumeM3);
  const warningMinutes = Math.round(Number(params.warningMinutes));
  const overdueMinutes = Math.round(Number(params.overdueMinutes));

  if (projectName.length < 2) {
    throw new Error('Project name must be at least 2 characters.');
  }
  if (!Number.isFinite(targetVolumeM3) || targetVolumeM3 < 100 || targetVolumeM3 > 500000) {
    throw new Error('Target volume must be between 100 and 500,000 m³.');
  }
  if (
    !Number.isFinite(warningMinutes) ||
    !Number.isFinite(overdueMinutes) ||
    warningMinutes < 5 ||
    overdueMinutes <= warningMinutes ||
    overdueMinutes > 360
  ) {
    throw new Error('Overdue threshold must exceed warning threshold (5–360 min).');
  }

  const configRef = doc(db, CONFIG_COLLECTION, CONFIG_DOC_ID);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(configRef);
      const payload = {
        projectName,
        targetVolumeM3,
        warningMinutes,
        overdueMinutes,
        updatedAt: serverTimestamp(),
      };
      if (snap.exists()) {
        tx.update(configRef, payload);
      } else {
        tx.set(configRef, payload);
      }
    });
  } catch (error) {
    if (isFatalFirestoreError(error)) {
      handleFirestoreError(error, OperationType.WRITE, `${CONFIG_COLLECTION}/${CONFIG_DOC_ID}`);
    }
    throw error;
  }

  return {
    config: {
      projectName,
      targetVolumeM3,
      warningMinutes,
      overdueMinutes,
      pinProtected: false,
      updatedAt: new Date().toISOString(),
    },
  };
}

export async function seedDemoShift(): Promise<LiveAppState> {
  try {
    const existing = await getDocs(query(collection(db, TRIPS_COLLECTION), limit(1)));
    if (!existing.empty) {
      return fetchInitialState();
    }

    const nowMs = Date.now();
    const min = 60_000;
    const actorUid = getOrCreateDeviceActorId();

    const demoEntries = [
      {
        code: 'TRP-DEMO-101',
        tmNumber: 'AP39WF7188',
        plantIndex: 0,
        qty: 8.0,
        batchNumber: 'B-101',
        temperatureC: 28.4,
        status: 'IN_TRANSIT' as TripStatus,
        dispatchedAgoMin: 74,
        driverMobile: '+91 98201 44102',
        notes: 'M40 Grade · Heavy junction traffic',
      },
      {
        code: 'TRP-DEMO-102',
        tmNumber: 'TG09U5069',
        plantIndex: 1,
        qty: 7.5,
        batchNumber: 'B-102',
        temperatureC: 27.9,
        status: 'IN_TRANSIT' as TripStatus,
        dispatchedAgoMin: 49,
        driverMobile: '+91 98201 55210',
        notes: 'M40 Grade · Slump 140mm',
      },
      {
        code: 'TRP-DEMO-103',
        tmNumber: 'TG07V4796',
        plantIndex: 5,
        qty: 7.0,
        batchNumber: 'B-103',
        temperatureC: 29.1,
        status: 'IN_TRANSIT' as TripStatus,
        dispatchedAgoMin: 23,
        driverMobile: '+91 98201 66789',
        notes: 'M35 Grade · Continuous raft pour',
      },
      {
        code: 'TRP-DEMO-104',
        tmNumber: 'AP39UU6455',
        plantIndex: 10,
        qty: 8.0,
        batchNumber: 'B-104',
        temperatureC: 28.0,
        status: 'IN_TRANSIT' as TripStatus,
        dispatchedAgoMin: 11,
        notes: 'M40 Grade · Priority boom slot',
      },
      {
        code: 'TRP-DEMO-105',
        tmNumber: 'AP39WQ1601',
        plantIndex: 3,
        qty: 7.5,
        batchNumber: 'B-105',
        temperatureC: 28.6,
        status: 'ARRIVED' as TripStatus,
        dispatchedAgoMin: 46,
        arrivedAgoMin: 14,
        pointIndex: 0,
        pumpIndex: 1,
        notes: 'M40 Grade · Unloading in progress',
      },
      {
        code: 'TRP-DEMO-106',
        tmNumber: 'AP39UQ8943',
        plantIndex: 7,
        qty: 9.0,
        batchNumber: 'B-106',
        temperatureC: 27.4,
        status: 'ARRIVED' as TripStatus,
        dispatchedAgoMin: 38,
        arrivedAgoMin: 7,
        pointIndex: 0,
        pumpIndex: 7,
        notes: 'M35 Grade · Active discharge',
      },
      {
        code: 'TRP-DEMO-107',
        tmNumber: 'AP39WR3377',
        plantIndex: 8,
        qty: 8.0,
        batchNumber: 'B-107',
        temperatureC: 29.3,
        status: 'COMPLETED' as TripStatus,
        dispatchedAgoMin: 115,
        arrivedAgoMin: 78,
        completedAgoMin: 52,
        pointIndex: 0,
        pumpIndex: 2,
        notes: 'M40 Grade · Cleared & washed out',
      },
      {
        code: 'TRP-DEMO-108',
        tmNumber: 'AP39WU3566',
        plantIndex: 9,
        qty: 7.5,
        batchNumber: 'B-108',
        temperatureC: 28.2,
        status: 'COMPLETED' as TripStatus,
        dispatchedAgoMin: 95,
        arrivedAgoMin: 61,
        completedAgoMin: 34,
        pointIndex: 0,
        pumpIndex: 9,
        notes: 'M40 Grade · Ready for re-dispatch',
      },
    ];

    const batch = writeBatch(db);
    for (const item of demoEntries) {
      const plant = RMX_PLANTS[item.plantIndex];
      const point = item.pointIndex !== undefined ? UNLOADING_POINTS[item.pointIndex] : undefined;
      const pump = item.pumpIndex !== undefined ? UNLOADING_PUMPS[item.pumpIndex] : undefined;
      const tmId = normalizeTmId(item.tmNumber);

      const tripRef = doc(db, TRIPS_COLLECTION, item.code);
      const mixerRef = doc(db, MIXERS_COLLECTION, tmId);

      batch.set(tripRef, {
        tripCode: item.code,
        tmId,
        tmNumber: item.tmNumber,
        plantId: plant.id,
        plantName: plant.name,
        quantityM3: item.qty,
        batchNumber: item.batchNumber,
        temperatureC: item.temperatureC,
        status: item.status,
        dispatcherUid: actorUid,
        dispatcherName: 'Shift Dispatcher',
        dispatchedAt: Timestamp.fromMillis(nowMs - item.dispatchedAgoMin * min),
        unloadingPointId: point ? point.id : '',
        unloadingPointName: point ? point.name : '',
        pumpId: pump ? pump.id : '',
        pumpName: pump ? pump.name : '',
        zone: pump ? pump.zone : '',
        receiverUid: point ? actorUid : '',
        receiverName: point ? 'Site Receiver' : '',
        arrivedAt:
          item.arrivedAgoMin !== undefined
            ? Timestamp.fromMillis(nowMs - item.arrivedAgoMin * min)
            : null,
        completedAt:
          item.completedAgoMin !== undefined
            ? Timestamp.fromMillis(nowMs - item.completedAgoMin * min)
            : null,
        hasDriverContact: Boolean(item.driverMobile),
        notes: item.notes,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(mixerRef, {
        tmId,
        tmNumber: item.tmNumber,
        status: item.status === 'COMPLETED' ? 'AVAILABLE' : item.status,
        activeTripId: item.status === 'COMPLETED' ? '' : item.code,
        lastPlantId: plant.id,
        lastPointId: point ? point.id : '',
        totalTrips: item.status === 'COMPLETED' ? 1 : 0,
        totalVolumeM3: item.status === 'COMPLETED' ? item.qty : 0,
        updatedAt: serverTimestamp(),
      });

      if (item.driverMobile) {
        batch.set(doc(db, TRIPS_COLLECTION, item.code, 'contact', 'driver'), {
          tripId: item.code,
          dispatcherUid: actorUid,
          driverMobile: item.driverMobile,
          createdAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
    return fetchInitialState();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, TRIPS_COLLECTION);
  }
}

export async function resetShiftData(): Promise<LiveAppState> {
  // Phase 1: Delete all trips (and their driver contact subdocuments) first so mixer delete rules pass cleanly
  try {
    for (let pass = 0; pass < 30; pass += 1) {
      const tripsSnap = await getDocs(query(collection(db, TRIPS_COLLECTION), limit(TRIP_PAGE_SIZE)));
      if (tripsSnap.empty) {
        break;
      }

      const refsToDelete = [
        ...tripsSnap.docs
          .filter((d) => Boolean(d.data().hasDriverContact))
          .map((d) => doc(db, TRIPS_COLLECTION, d.id, 'contact', 'driver')),
        ...tripsSnap.docs.map((d) => d.ref),
      ];

      for (let i = 0; i < refsToDelete.length; i += 400) {
        const batch = writeBatch(db);
        for (const ref of refsToDelete.slice(i, i + 400)) {
          batch.delete(ref);
        }
        await batch.commit();
      }

      if (tripsSnap.size < TRIP_PAGE_SIZE) {
        break;
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, TRIPS_COLLECTION);
  }

  // Phase 2: Delete all mixer locks once trips are completely cleared
  try {
    for (let pass = 0; pass < 10; pass += 1) {
      const mixersSnap = await getDocs(query(collection(db, MIXERS_COLLECTION), limit(MIXER_PAGE_SIZE)));
      if (mixersSnap.empty) {
        break;
      }

      const mixerRefs = mixersSnap.docs.map((d) => d.ref);
      for (let i = 0; i < mixerRefs.length; i += 400) {
        const batch = writeBatch(db);
        for (const ref of mixerRefs.slice(i, i + 400)) {
          batch.delete(ref);
        }
        await batch.commit();
      }

      if (mixersSnap.size < MIXER_PAGE_SIZE) {
        break;
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, MIXERS_COLLECTION);
  }

  // Phase 3: Bump shiftEpoch so all 20-30 active browsers wipe their IndexedDB cache immediately
  const nextEpoch = String(Date.now());
  const configRef = doc(db, CONFIG_COLLECTION, CONFIG_DOC_ID);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(configRef);
      const existingCfg = mapConfigDoc(snap.exists() ? snap.data() : undefined);
      const projectName =
        existingCfg.projectName.trim().slice(0, 100).length >= 2
          ? existingCfg.projectName.trim().slice(0, 100)
          : DEFAULT_CAMPAIGN_CONFIG.projectName;
      const targetVolumeM3 =
        Number.isFinite(existingCfg.targetVolumeM3) &&
        existingCfg.targetVolumeM3 >= 100 &&
        existingCfg.targetVolumeM3 <= 500000
          ? existingCfg.targetVolumeM3
          : DEFAULT_CAMPAIGN_CONFIG.targetVolumeM3;
      const warningMinutes =
        Number.isFinite(existingCfg.warningMinutes) &&
        existingCfg.warningMinutes >= 5 &&
        existingCfg.warningMinutes <= 240
          ? existingCfg.warningMinutes
          : DEFAULT_CAMPAIGN_CONFIG.warningMinutes;
      const overdueMinutes =
        Number.isFinite(existingCfg.overdueMinutes) &&
        existingCfg.overdueMinutes > warningMinutes &&
        existingCfg.overdueMinutes <= 360
          ? existingCfg.overdueMinutes
          : Math.max(warningMinutes + 15, DEFAULT_CAMPAIGN_CONFIG.overdueMinutes);

      tx.set(configRef, {
        projectName,
        targetVolumeM3,
        warningMinutes,
        overdueMinutes,
        shiftEpoch: nextEpoch,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${CONFIG_COLLECTION}/${CONFIG_DOC_ID}`);
  }

  await clearSyncCache(CACHE_SCOPE_ID, nextEpoch);
  return fetchInitialState();
}

export async function deleteInTransitTrip(
  tripId: string,
): Promise<{ tripId: string; tmNumber: string; mixerReleased: boolean }> {
  const cleanTripId = String(tripId || '').trim();
  if (!cleanTripId) {
    throw new Error('Select a valid in-transit trip to delete.');
  }

  const tripRef = doc(db, TRIPS_COLLECTION, cleanTripId);
  let tmNumber = '';
  let mixerReleased = false;

  try {
    await runTransaction(db, async (tx) => {
      const tripSnap = await tx.get(tripRef);
      if (!tripSnap.exists()) {
        throw new Error('Trip not found or already deleted.');
      }

      const tripData = tripSnap.data();
      if (tripData.status !== 'IN_TRANSIT') {
        throw new Error('Only trips currently IN TRANSIT can be deleted from this panel.');
      }

      tmNumber = String(tripData.tmNumber || cleanTripId);
      const tmId = String(tripData.tmId || '').trim();
      const hasDriverContact = Boolean(tripData.hasDriverContact);

      const mixerRef = tmId ? doc(db, MIXERS_COLLECTION, tmId) : null;
      const mixerSnap = mixerRef ? await tx.get(mixerRef) : null;

      if (hasDriverContact) {
        tx.delete(doc(db, TRIPS_COLLECTION, cleanTripId, 'contact', 'driver'));
      }
      tx.delete(tripRef);

      if (mixerRef && mixerSnap && mixerSnap.exists()) {
        const mixerData = mixerSnap.data();
        if (String(mixerData.activeTripId || '') === cleanTripId) {
          tx.update(mixerRef, {
            status: 'AVAILABLE',
            activeTripId: '',
            updatedAt: serverTimestamp(),
          });
          mixerReleased = true;
        }
      }
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Trip not found') ||
        error.message.includes('Only trips currently IN TRANSIT'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.DELETE, `${TRIPS_COLLECTION}/${cleanTripId}`);
  }

  await deleteTripDeltas(CACHE_SCOPE_ID, [cleanTripId]);
  for (const listener of localTripRemovalListeners) {
    listener(cleanTripId);
  }

  return {
    tripId: cleanTripId,
    tmNumber,
    mixerReleased,
  };
}

const CLEAR_SHIFT_FALLBACK_SALT = 'mf_cs_salt_96aa3796';
const CLEAR_SHIFT_FALLBACK_HASH =
  '15e078304bbf13352e582544bb264596d93f7201aa2fd2fa22c652cad0f8c238';
const CONTROL_TOWER_FALLBACK_SALT = 'mf_ct_salt_1540bc4c';
const CONTROL_TOWER_FALLBACK_HASH =
  'ef7a65808f659f004f03ff45b9df14a257a47d0c9fd8a0c56bb1011ae2920d72';
const DELETE_TRANSIT_FALLBACK_SALT = 'mf_dt_salt_0e07f7be';
const DELETE_TRANSIT_FALLBACK_HASH =
  'a3e66fbfd1dc1fdfe0c9a98b853f50990eb17c522f2e06b7b754d25857f3b348';

function sha256FallbackSync(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const bitLen = bytes.length * 8;
  const totalLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(totalLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(totalLen - 4, bitLen >>> 0, false);
  view.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000) >>> 0, false);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  return Array.from(H)
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

async function sha256Hex(input: string): Promise<string> {
  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    try {
      const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      // fall through to JS implementation
    }
  }
  return sha256FallbackSync(input);
}

function constantTimeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function verifySaltedHashFallback(
  password: string,
  salt: string,
  expectedHashHex: string,
  defaultError: string,
): Promise<void> {
  const actual = await sha256Hex(`${salt}:${password.trim()}`);
  if (!constantTimeHexEqual(actual, expectedHashHex)) {
    throw new Error(defaultError);
  }
}

async function postPasswordVerification(
  endpoint: string,
  password: string,
  defaultError: string,
  fallbackSalt: string,
  fallbackHashHex: string,
): Promise<void> {
  const trimmed = password.trim();
  if (!trimmed) {
    throw new Error('Please enter the password.');
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8_000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: trimmed }),
      signal: controller.signal,
    });

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('application/json')) {
      const data = (await res.json()) as { authorized?: unknown; error?: unknown };
      if (res.ok && data?.authorized === true) {
        return;
      }
      if (res.status === 400 || res.status === 401 || res.status === 429) {
        throw new Error(
          typeof data?.error === 'string' && data.error.trim() ? data.error : defaultError,
        );
      }
    }

    // Backend verification API is unavailable (e.g., static shared hosting); use salted hash check
    await verifySaltedHashFallback(trimmed, fallbackSalt, fallbackHashHex, defaultError);
  } catch (error) {
    if (error instanceof Error && error.message && (
      error.message.includes('Incorrect password') ||
      error.message.includes('Too many incorrect') ||
      error.message.includes('Enter the') ||
      error.message.includes('Please enter')
    )) {
      throw error;
    }
    // Network/timeout/abort when /api is unreachable -> verify via salted hash fallback
    await verifySaltedHashFallback(trimmed, fallbackSalt, fallbackHashHex, defaultError);
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function verifyClearShiftPassword(password: string): Promise<void> {
  return postPasswordVerification(
    '/api/clear-shift/verify',
    password,
    'Incorrect password. Shift data was not cleared.',
    CLEAR_SHIFT_FALLBACK_SALT,
    CLEAR_SHIFT_FALLBACK_HASH,
  );
}

export async function verifyControlTowerPassword(password: string): Promise<void> {
  return postPasswordVerification(
    '/api/control-tower/verify',
    password,
    'Incorrect password. Control Tower remains locked.',
    CONTROL_TOWER_FALLBACK_SALT,
    CONTROL_TOWER_FALLBACK_HASH,
  );
}

export async function verifyDeleteTransitPassword(password: string): Promise<void> {
  return postPasswordVerification(
    '/api/delete-transit-trip/verify',
    password,
    'Incorrect password. Transit trip was not deleted.',
    DELETE_TRANSIT_FALLBACK_SALT,
    DELETE_TRANSIT_FALLBACK_HASH,
  );
}

