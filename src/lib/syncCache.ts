import type { MixerRecord, TripRecord } from '../types/domain';

export interface SyncCacheMeta {
  id: 'state';
  shiftEpoch: string;
  tripWatermarkMs: number;
  mixerWatermarkMs: number;
}

export interface LoadedSyncCache {
  meta: SyncCacheMeta;
  trips: TripRecord[];
  mixers: MixerRecord[];
}

const DB_VERSION = 1;
const STORE_META = 'meta';
const STORE_TRIPS = 'trips';
const STORE_MIXERS = 'mixers';

function openCacheDb(scopeId: string): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof window === 'undefined' || !('indexedDB' in window)) {
        resolve(null);
        return;
      }
      const dbName = `mixflow_sync_${scopeId || 'default'}_v${DB_VERSION}`;
      const req = window.indexedDB.open(dbName, DB_VERSION);

      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_TRIPS)) {
          db.createObjectStore(STORE_TRIPS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_MIXERS)) {
          db.createObjectStore(STORE_MIXERS, { keyPath: 'tmId' });
        }
      };

      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
}

function reqPromise<T>(req: IDBRequest<T>, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    req.onsuccess = () => resolve(req.result ?? fallback);
    req.onerror = () => resolve(fallback);
  });
}

export async function loadSyncCache(scopeId: string): Promise<LoadedSyncCache> {
  const empty: LoadedSyncCache = {
    meta: { id: 'state', shiftEpoch: '', tripWatermarkMs: 0, mixerWatermarkMs: 0 },
    trips: [],
    mixers: [],
  };

  const db = await openCacheDb(scopeId);
  if (!db) return empty;

  try {
    const tx = db.transaction([STORE_META, STORE_TRIPS, STORE_MIXERS], 'readonly');
    const metaReq = tx.objectStore(STORE_META).get('state');
    const tripsReq = tx.objectStore(STORE_TRIPS).getAll();
    const mixersReq = tx.objectStore(STORE_MIXERS).getAll();

    const [metaRaw, tripsRaw, mixersRaw] = await Promise.all([
      reqPromise<SyncCacheMeta | undefined>(metaReq, undefined),
      reqPromise<TripRecord[]>(tripsReq, []),
      reqPromise<MixerRecord[]>(mixersReq, []),
    ]);

    return {
      meta: {
        id: 'state',
        shiftEpoch: typeof metaRaw?.shiftEpoch === 'string' ? metaRaw.shiftEpoch : '',
        tripWatermarkMs:
          typeof metaRaw?.tripWatermarkMs === 'number' && Number.isFinite(metaRaw.tripWatermarkMs)
            ? metaRaw.tripWatermarkMs
            : 0,
        mixerWatermarkMs:
          typeof metaRaw?.mixerWatermarkMs === 'number' && Number.isFinite(metaRaw.mixerWatermarkMs)
            ? metaRaw.mixerWatermarkMs
            : 0,
      },
      trips: Array.isArray(tripsRaw) ? tripsRaw : [],
      mixers: Array.isArray(mixersRaw) ? mixersRaw : [],
    };
  } catch {
    return empty;
  } finally {
    db.close();
  }
}

export async function persistTripDeltas(
  scopeId: string,
  trips: TripRecord[],
  metaPatch?: Partial<Omit<SyncCacheMeta, 'id'>>,
): Promise<void> {
  if (trips.length === 0 && !metaPatch) return;
  const db = await openCacheDb(scopeId);
  if (!db) return;

  try {
    const stores = trips.length > 0 && metaPatch ? [STORE_TRIPS, STORE_META] : trips.length > 0 ? [STORE_TRIPS] : [STORE_META];
    const tx = db.transaction(stores, 'readwrite');
    if (trips.length > 0) {
      const store = tx.objectStore(STORE_TRIPS);
      for (const t of trips) {
        store.put(t);
      }
    }
    if (metaPatch) {
      const metaStore = tx.objectStore(STORE_META);
      const existing = await reqPromise<SyncCacheMeta | undefined>(metaStore.get('state'), undefined);
      metaStore.put({
        id: 'state',
        shiftEpoch: metaPatch.shiftEpoch ?? existing?.shiftEpoch ?? '',
        tripWatermarkMs: metaPatch.tripWatermarkMs ?? existing?.tripWatermarkMs ?? 0,
        mixerWatermarkMs: metaPatch.mixerWatermarkMs ?? existing?.mixerWatermarkMs ?? 0,
      });
    }
    await txDone(tx);
  } catch {
    // ignore IndexedDB write failure; in-memory state remains authoritative
  } finally {
    db.close();
  }
}

export async function deleteTripDeltas(scopeId: string, tripIds: string[]): Promise<void> {
  if (tripIds.length === 0) return;
  const db = await openCacheDb(scopeId);
  if (!db) return;

  try {
    const tx = db.transaction([STORE_TRIPS], 'readwrite');
    const store = tx.objectStore(STORE_TRIPS);
    for (const id of tripIds) {
      if (id) {
        store.delete(id);
      }
    }
    await txDone(tx);
  } catch {
    // ignore IndexedDB delete failure
  } finally {
    db.close();
  }
}

export async function persistMixerDeltas(
  scopeId: string,
  mixers: MixerRecord[],
  metaPatch?: Partial<Omit<SyncCacheMeta, 'id'>>,
): Promise<void> {
  if (mixers.length === 0 && !metaPatch) return;
  const db = await openCacheDb(scopeId);
  if (!db) return;

  try {
    const stores = mixers.length > 0 && metaPatch ? [STORE_MIXERS, STORE_META] : mixers.length > 0 ? [STORE_MIXERS] : [STORE_META];
    const tx = db.transaction(stores, 'readwrite');
    if (mixers.length > 0) {
      const store = tx.objectStore(STORE_MIXERS);
      for (const m of mixers) {
        store.put(m);
      }
    }
    if (metaPatch) {
      const metaStore = tx.objectStore(STORE_META);
      const existing = await reqPromise<SyncCacheMeta | undefined>(metaStore.get('state'), undefined);
      metaStore.put({
        id: 'state',
        shiftEpoch: metaPatch.shiftEpoch ?? existing?.shiftEpoch ?? '',
        tripWatermarkMs: metaPatch.tripWatermarkMs ?? existing?.tripWatermarkMs ?? 0,
        mixerWatermarkMs: metaPatch.mixerWatermarkMs ?? existing?.mixerWatermarkMs ?? 0,
      });
    }
    await txDone(tx);
  } catch {
    // ignore IndexedDB write failure
  } finally {
    db.close();
  }
}

export async function clearSyncCache(scopeId: string, nextShiftEpoch = ''): Promise<void> {
  const db = await openCacheDb(scopeId);
  if (!db) return;

  try {
    const tx = db.transaction([STORE_META, STORE_TRIPS, STORE_MIXERS], 'readwrite');
    tx.objectStore(STORE_TRIPS).clear();
    tx.objectStore(STORE_MIXERS).clear();
    tx.objectStore(STORE_META).put({
      id: 'state',
      shiftEpoch: nextShiftEpoch,
      tripWatermarkMs: 0,
      mixerWatermarkMs: 0,
    });
    await txDone(tx);
  } catch {
    // ignore IndexedDB clear errors
  } finally {
    db.close();
  }
}
