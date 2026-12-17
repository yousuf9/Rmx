import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const PRIMARY_DATA_DIR = path.resolve(__dirname, '.data');
const FALLBACK_DATA_DIR = path.join(os.tmpdir(), 'mixflow-data');

function resolveDataFile(): string {
  for (const dir of [PRIMARY_DATA_DIR, FALLBACK_DATA_DIR]) {
    try {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.accessSync(dir, fs.constants.W_OK);
      return path.join(dir, 'mixflow-store.json');
    } catch {
      // Try next writable directory
    }
  }
  return path.join(PRIMARY_DATA_DIR, 'mixflow-store.json');
}

const DATA_FILE = resolveDataFile();
const DATA_DIR = path.dirname(DATA_FILE);

interface RmxPlant {
  id: string;
  name: string;
}

interface UnloadingPoint {
  id: string;
  name: string;
}

const RMX_PLANTS: RmxPlant[] = [
  { id: 'RMX-01', name: 'North Batching Plant' },
  { id: 'RMX-02', name: 'East Yard Batching' },
  { id: 'RMX-03', name: 'Industrial Park RMX' },
  { id: 'RMX-04', name: 'West Quarry Plant' },
  { id: 'RMX-05', name: 'Riverfront Batching' },
  { id: 'RMX-06', name: 'Central Hub RMX' },
  { id: 'RMX-07', name: 'Highway 9 Plant' },
  { id: 'RMX-08', name: 'South Sector RMX' },
  { id: 'RMX-09', name: 'Port Terminal Plant' },
  { id: 'RMX-10', name: 'Airport Zone RMX' },
];

const UNLOADING_POINTS: UnloadingPoint[] = [
  { id: 'UP-01', name: 'Foundation Raft A' },
  { id: 'UP-02', name: 'Core Wall Pump Bay' },
  { id: 'UP-03', name: 'Pier Cap North' },
  { id: 'UP-04', name: 'Podium Slab Zone B' },
  { id: 'UP-05', name: 'Deck Pour East' },
];

type TripStatus = 'IN_TRANSIT' | 'ARRIVED' | 'COMPLETED';
type MixerStatus = 'AVAILABLE' | 'IN_TRANSIT' | 'ARRIVED';

interface StoredTrip {
  id: string;
  tripCode: string;
  tmId: string;
  tmNumber: string;
  plantId: string;
  plantName: string;
  quantityM3: number;
  status: TripStatus;
  dispatcherName: string;
  dispatchedAt: string;
  unloadingPointId: string;
  unloadingPointName: string;
  receiverName: string;
  arrivedAt: string | null;
  completedAt: string | null;
  hasDriverContact: boolean;
  notes: string;
  updatedAt: string;
}

interface StoredMixer {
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

interface StoredConfig {
  projectName: string;
  targetVolumeM3: number;
  warningMinutes: number;
  overdueMinutes: number;
  shiftPin: string;
  updatedAt: string;
}

interface StoreData {
  config: StoredConfig;
  trips: Record<string, StoredTrip>;
  mixers: Record<string, StoredMixer>;
  driverContacts: Record<string, string>;
}

function createDefaultStore(): StoreData {
  return {
    config: {
      projectName: 'Continuous Concrete Pour — 21,000 m³ Supply',
      targetVolumeM3: 21000,
      warningMinutes: 45,
      overdueMinutes: 60,
      shiftPin: '',
      updatedAt: new Date().toISOString(),
    },
    trips: {},
    mixers: {},
    driverContacts: {},
  };
}

function loadStore(): StoreData {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = fs.readFileSync(DATA_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<StoreData>;
      const fallback = createDefaultStore();
      return {
        config: { ...fallback.config, ...(parsed.config || {}) },
        trips: parsed.trips || {},
        mixers: parsed.mixers || {},
        driverContacts: parsed.driverContacts || {},
      };
    }
  } catch (err) {
    console.error('Failed to read store, starting fresh:', err);
  }
  return createDefaultStore();
}

let store: StoreData = loadStore();

function saveStore(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmpFile = `${DATA_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), 'utf-8');
    fs.renameSync(tmpFile, DATA_FILE);
  } catch (err) {
    console.error('Failed to persist store:', err);
  }
}

function getPublicState() {
  return {
    config: {
      projectName: store.config.projectName,
      targetVolumeM3: store.config.targetVolumeM3,
      warningMinutes: store.config.warningMinutes,
      overdueMinutes: store.config.overdueMinutes,
      pinProtected: Boolean(store.config.shiftPin),
      updatedAt: store.config.updatedAt,
    },
    trips: Object.values(store.trips),
    mixers: Object.values(store.mixers),
  };
}

// Connected Server-Sent Events clients for instant live sync across phones & Control Tower
const sseClients = new Set<express.Response>();

function broadcastState(): void {
  const payload = `event: state\ndata: ${JSON.stringify(getPublicState())}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function normalizeTmId(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 24);
}

function formatTmNumber(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '-').slice(0, 24);
}

function generateTripCode(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  let code = '';
  do {
    const rand = Math.floor(1000 + Math.random() * 9000);
    code = `TRP-${hh}${mm}-${rand}`;
  } while (store.trips[code]);
  return code;
}

function checkPin(req: express.Request, res: express.Response): boolean {
  if (!store.config.shiftPin) return true;
  const provided = String(req.header('x-shift-pin') || '').trim();
  if (provided !== store.config.shiftPin) {
    res.status(401).json({ error: 'Invalid 4-digit Shift PIN.', code: 'PIN_REQUIRED' });
    return false;
  }
  return true;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  // Live SSE stream
  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-store, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    sseClients.add(res);
    res.write(`event: state\ndata: ${JSON.stringify(getPublicState())}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(res);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  // Fetch current snapshot
  app.get('/api/state', (_req, res) => {
    res.json(getPublicState());
  });

  // Verify shift PIN
  app.post('/api/verify-pin', (req, res) => {
    if (!store.config.shiftPin) {
      res.json({ valid: true });
      return;
    }
    const pin = String(req.body?.pin || '').trim();
    res.json({ valid: pin === store.config.shiftPin });
  });

  // Update campaign config & optional shift PIN
  app.put('/api/config', (req, res) => {
    if (!checkPin(req, res)) return;
    const projectName = String(req.body?.projectName || '').trim().slice(0, 100);
    const targetVolumeM3 = Number(req.body?.targetVolumeM3);
    const warningMinutes = Math.round(Number(req.body?.warningMinutes));
    const overdueMinutes = Math.round(Number(req.body?.overdueMinutes));
    const shiftPinRaw = req.body?.shiftPin;

    if (projectName.length < 2) {
      res.status(400).json({ error: 'Project name must be at least 2 characters.' });
      return;
    }
    if (!Number.isFinite(targetVolumeM3) || targetVolumeM3 < 100 || targetVolumeM3 > 500000) {
      res.status(400).json({ error: 'Target volume must be between 100 and 500,000 m³.' });
      return;
    }
    if (
      !Number.isFinite(warningMinutes) ||
      !Number.isFinite(overdueMinutes) ||
      warningMinutes < 5 ||
      overdueMinutes <= warningMinutes ||
      overdueMinutes > 360
    ) {
      res.status(400).json({ error: 'Overdue threshold must exceed warning threshold (5–360 min).' });
      return;
    }

    let nextPin = store.config.shiftPin;
    if (typeof shiftPinRaw === 'string') {
      const cleaned = shiftPinRaw.trim();
      if (cleaned.length > 0 && !/^\d{4,6}$/.test(cleaned)) {
        res.status(400).json({ error: 'Shift PIN must be 4 to 6 digits (or leave empty to disable).' });
        return;
      }
      nextPin = cleaned;
    }

    store.config = {
      projectName,
      targetVolumeM3,
      warningMinutes,
      overdueMinutes,
      shiftPin: nextPin,
      updatedAt: new Date().toISOString(),
    };
    saveStore();
    broadcastState();
    const state = getPublicState();
    res.json({ config: state.config, state });
  });

  // Dispatch Transit Mixer (atomic lock check + Trip ID + server timestamp)
  app.post('/api/trips/dispatch', (req, res) => {
    if (!checkPin(req, res)) return;

    const tmNumberRaw = String(req.body?.tmNumber || '');
    const tmId = normalizeTmId(tmNumberRaw);
    const tmNumber = formatTmNumber(tmNumberRaw);
    const quantityM3 = Number(req.body?.quantityM3);
    const plantId = String(req.body?.plantId || '').trim();
    const dispatcherName = String(req.body?.dispatcherName || 'Plant Operator').trim().slice(0, 80) || 'Plant Operator';
    const driverMobile = String(req.body?.driverMobile || '').trim();
    const notes = String(req.body?.notes || '').trim().slice(0, 200);

    if (tmId.length < 2 || tmId.length > 24) {
      res.status(400).json({ error: 'Enter a valid TM registration number (2–24 characters).' });
      return;
    }
    if (!Number.isFinite(quantityM3) || quantityM3 < 0.1 || quantityM3 > 15) {
      res.status(400).json({ error: 'Quantity must be between 0.1 and 15.0 m³.' });
      return;
    }
    const plant = RMX_PLANTS.find((p) => p.id === plantId);
    if (!plant) {
      res.status(400).json({ error: 'Selected RMX plant is invalid.' });
      return;
    }
    if (driverMobile.length > 0 && (driverMobile.length < 5 || driverMobile.length > 24 || !/^[0-9+\-\s()]+$/.test(driverMobile))) {
      res.status(400).json({ error: 'Driver mobile number must be 5–24 digits.' });
      return;
    }

    const existingMixer = store.mixers[tmId];
    if (existingMixer && existingMixer.status !== 'AVAILABLE') {
      res.status(409).json({
        error: `${existingMixer.tmNumber} is currently ${
          existingMixer.status === 'IN_TRANSIT' ? 'IN TRANSIT' : 'UNLOADING ON SITE'
        } (Trip ${existingMixer.activeTripId}). Complete unloading before dispatching again.`,
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const tripCode = generateTripCode();
    const trip: StoredTrip = {
      id: tripCode,
      tripCode,
      tmId,
      tmNumber,
      plantId: plant.id,
      plantName: plant.name,
      quantityM3: Number(quantityM3.toFixed(2)),
      status: 'IN_TRANSIT',
      dispatcherName,
      dispatchedAt: nowIso,
      unloadingPointId: '',
      unloadingPointName: '',
      receiverName: '',
      arrivedAt: null,
      completedAt: null,
      hasDriverContact: driverMobile.length > 0,
      notes,
      updatedAt: nowIso,
    };

    store.trips[trip.id] = trip;
    store.mixers[tmId] = {
      tmId,
      tmNumber,
      status: 'IN_TRANSIT',
      activeTripId: trip.id,
      lastPlantId: plant.id,
      lastPointId: existingMixer ? existingMixer.lastPointId : '',
      totalTrips: existingMixer ? existingMixer.totalTrips : 0,
      totalVolumeM3: existingMixer ? existingMixer.totalVolumeM3 : 0,
      updatedAt: nowIso,
    };

    if (driverMobile.length > 0) {
      store.driverContacts[trip.id] = driverMobile;
    }

    saveStore();
    broadcastState();
    res.status(201).json({ trip, state: getPublicState() });
  });

  // Acknowledge Arrival at Unloading Point
  app.post('/api/trips/:tripId/arrive', (req, res) => {
    if (!checkPin(req, res)) return;
    const tripId = String(req.params.tripId || '');
    const trip = store.trips[tripId];
    if (!trip) {
      res.status(404).json({ error: 'Trip not found.' });
      return;
    }
    if (trip.status !== 'IN_TRANSIT') {
      res.status(409).json({ error: `Trip ${trip.tripCode} is already ${trip.status}.` });
      return;
    }

    const pointId = String(req.body?.pointId || '').trim();
    const point = UNLOADING_POINTS.find((u) => u.id === pointId);
    if (!point) {
      res.status(400).json({ error: 'Selected unloading point is invalid.' });
      return;
    }

    const receiverName = String(req.body?.receiverName || 'Site Receiver').trim().slice(0, 80) || 'Site Receiver';
    const nowIso = new Date().toISOString();

    trip.status = 'ARRIVED';
    trip.unloadingPointId = point.id;
    trip.unloadingPointName = point.name;
    trip.receiverName = receiverName;
    trip.arrivedAt = nowIso;
    trip.updatedAt = nowIso;

    const mixer = store.mixers[trip.tmId];
    if (mixer) {
      mixer.status = 'ARRIVED';
      mixer.lastPointId = point.id;
      mixer.updatedAt = nowIso;
    }

    saveStore();
    broadcastState();
    res.json({ trip, state: getPublicState() });
  });

  // Complete Unloading (closes trip & releases mixer for dispatch from any plant)
  app.post('/api/trips/:tripId/complete', (req, res) => {
    if (!checkPin(req, res)) return;
    const tripId = String(req.params.tripId || '');
    const trip = store.trips[tripId];
    if (!trip) {
      res.status(404).json({ error: 'Trip not found.' });
      return;
    }
    if (trip.status !== 'ARRIVED') {
      res.status(409).json({ error: 'Only ARRIVED mixers can be marked as unloading completed.' });
      return;
    }

    const nowIso = new Date().toISOString();
    trip.status = 'COMPLETED';
    trip.completedAt = nowIso;
    trip.updatedAt = nowIso;

    const mixer = store.mixers[trip.tmId];
    if (mixer) {
      mixer.status = 'AVAILABLE';
      mixer.activeTripId = '';
      mixer.totalTrips += 1;
      mixer.totalVolumeM3 = Number((mixer.totalVolumeM3 + trip.quantityM3).toFixed(2));
      mixer.updatedAt = nowIso;
    }

    saveStore();
    broadcastState();
    res.json({ trip, state: getPublicState() });
  });

  // Delete any trip entry and recompute mixer lock/totals from remaining trips
  app.delete('/api/trips/:tripId', (req, res) => {
    if (!checkPin(req, res)) return;
    const tripId = String(req.params.tripId || '');
    const trip = store.trips[tripId];
    if (!trip) {
      res.status(404).json({ error: 'Trip entry not found.' });
      return;
    }

    const { tmId } = trip;
    delete store.trips[tripId];
    delete store.driverContacts[tripId];

    const remainingForMixer = Object.values(store.trips)
      .filter((t) => t.tmId === tmId)
      .sort((a, b) => Date.parse(b.dispatchedAt) - Date.parse(a.dispatchedAt));

    if (remainingForMixer.length === 0) {
      delete store.mixers[tmId];
    } else {
      const activeTrip = remainingForMixer.find((t) => t.status !== 'COMPLETED') ?? null;
      const completedTrips = remainingForMixer.filter((t) => t.status === 'COMPLETED');
      const latestTrip = remainingForMixer[0];
      const latestWithPoint = remainingForMixer.find((t) => Boolean(t.unloadingPointId));

      store.mixers[tmId] = {
        tmId,
        tmNumber: latestTrip.tmNumber,
        status: activeTrip ? (activeTrip.status as MixerStatus) : 'AVAILABLE',
        activeTripId: activeTrip ? activeTrip.id : '',
        lastPlantId: latestTrip.plantId,
        lastPointId: latestWithPoint ? latestWithPoint.unloadingPointId : '',
        totalTrips: completedTrips.length,
        totalVolumeM3: Number(
          completedTrips.reduce((sum, t) => sum + t.quantityM3, 0).toFixed(2),
        ),
        updatedAt: new Date().toISOString(),
      };
    }

    saveStore();
    broadcastState();
    res.json({ deletedTripId: tripId, state: getPublicState() });
  });

  // On-demand driver mobile lookup
  app.get('/api/trips/:tripId/contact', (req, res) => {
    const tripId = String(req.params.tripId || '');
    const mobile = store.driverContacts[tripId] || null;
    res.json({ driverMobile: mobile });
  });

  // Load Demo Shift (explicit button on Control Tower)
  app.post('/api/demo-shift', (req, res) => {
    if (!checkPin(req, res)) return;
    const nowMs = Date.now();
    const min = 60_000;

    const demoEntries = [
      {
        code: 'TRP-DEMO-101',
        tmNumber: 'TM-04-8821',
        plantIndex: 2,
        qty: 8.0,
        status: 'IN_TRANSIT' as TripStatus,
        dispatchedAgoMin: 74,
        driverMobile: '+91 98201 44102',
        notes: 'M40 Grade · Heavy junction traffic',
      },
      {
        code: 'TRP-DEMO-102',
        tmNumber: 'TM-01-4092',
        plantIndex: 0,
        qty: 7.5,
        status: 'IN_TRANSIT' as TripStatus,
        dispatchedAgoMin: 49,
        driverMobile: '+91 98201 55210',
        notes: 'M40 Grade · Slump 140mm',
      },
      {
        code: 'TRP-DEMO-103',
        tmNumber: 'TM-06-3118',
        plantIndex: 5,
        qty: 7.0,
        status: 'IN_TRANSIT' as TripStatus,
        dispatchedAgoMin: 23,
        driverMobile: '+91 98201 66789',
        notes: 'M35 Grade · Continuous raft pour',
      },
      {
        code: 'TRP-DEMO-104',
        tmNumber: 'TM-08-7740',
        plantIndex: 7,
        qty: 8.0,
        status: 'IN_TRANSIT' as TripStatus,
        dispatchedAgoMin: 11,
        notes: 'M40 Grade · Priority boom slot',
      },
      {
        code: 'TRP-DEMO-105',
        tmNumber: 'TM-02-5219',
        plantIndex: 1,
        qty: 7.5,
        status: 'ARRIVED' as TripStatus,
        dispatchedAgoMin: 46,
        arrivedAgoMin: 14,
        pointIndex: 0,
        notes: 'M40 Grade · Connected to Boom 1',
      },
      {
        code: 'TRP-DEMO-106',
        tmNumber: 'TM-05-6034',
        plantIndex: 4,
        qty: 9.0,
        status: 'ARRIVED' as TripStatus,
        dispatchedAgoMin: 38,
        arrivedAgoMin: 7,
        pointIndex: 2,
        notes: 'M35 Grade · Pier cap pour',
      },
      {
        code: 'TRP-DEMO-107',
        tmNumber: 'TM-09-1184',
        plantIndex: 8,
        qty: 8.0,
        status: 'COMPLETED' as TripStatus,
        dispatchedAgoMin: 115,
        arrivedAgoMin: 78,
        completedAgoMin: 52,
        pointIndex: 1,
        notes: 'M40 Grade · Cleared & washed out',
      },
      {
        code: 'TRP-DEMO-108',
        tmNumber: 'TM-10-2950',
        plantIndex: 9,
        qty: 7.5,
        status: 'COMPLETED' as TripStatus,
        dispatchedAgoMin: 95,
        arrivedAgoMin: 61,
        completedAgoMin: 34,
        pointIndex: 3,
        notes: 'M40 Grade · Ready for re-dispatch',
      },
    ];

    const nowIso = new Date().toISOString();
    for (const item of demoEntries) {
      const plant = RMX_PLANTS[item.plantIndex];
      const point = item.pointIndex !== undefined ? UNLOADING_POINTS[item.pointIndex] : undefined;
      const tmId = normalizeTmId(item.tmNumber);

      store.trips[item.code] = {
        id: item.code,
        tripCode: item.code,
        tmId,
        tmNumber: item.tmNumber,
        plantId: plant.id,
        plantName: plant.name,
        quantityM3: item.qty,
        status: item.status,
        dispatcherName: 'Shift Dispatcher',
        dispatchedAt: new Date(nowMs - item.dispatchedAgoMin * min).toISOString(),
        unloadingPointId: point ? point.id : '',
        unloadingPointName: point ? point.name : '',
        receiverName: point ? 'Site Receiver' : '',
        arrivedAt: item.arrivedAgoMin !== undefined ? new Date(nowMs - item.arrivedAgoMin * min).toISOString() : null,
        completedAt: item.completedAgoMin !== undefined ? new Date(nowMs - item.completedAgoMin * min).toISOString() : null,
        hasDriverContact: Boolean(item.driverMobile),
        notes: item.notes,
        updatedAt: nowIso,
      };

      store.mixers[tmId] = {
        tmId,
        tmNumber: item.tmNumber,
        status: item.status === 'COMPLETED' ? 'AVAILABLE' : item.status,
        activeTripId: item.status === 'COMPLETED' ? '' : item.code,
        lastPlantId: plant.id,
        lastPointId: point ? point.id : '',
        totalTrips: item.status === 'COMPLETED' ? 1 : 0,
        totalVolumeM3: item.status === 'COMPLETED' ? item.qty : 0,
        updatedAt: nowIso,
      };

      if (item.driverMobile) {
        store.driverContacts[item.code] = item.driverMobile;
      }
    }

    saveStore();
    broadcastState();
    res.json(getPublicState());
  });

  // Reset Shift (clear test/demo data)
  app.post('/api/reset-shift', (req, res) => {
    if (!checkPin(req, res)) return;
    store.trips = {};
    store.mixers = {};
    store.driverContacts = {};
    saveStore();
    broadcastState();
    res.json(getPublicState());
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Mount Vite middleware in development or static dist/ in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MixFlow Dispatch server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
