import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Database,
  Download,
  Eye,
  EyeOff,
  LayoutDashboard,
  Lock,
  MapPin,
  Phone,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  formatDuration,
  formatShortTime,
  getPumpsByZone,
  RMX_PLANTS,
  UNLOADING_POINTS,
  UNLOADING_PUMPS,
  UNLOADING_ZONES,
} from '../constants/stations';
import {
  acknowledgeArrival,
  completeUnloading,
  deleteInTransitTrip,
  fetchDriverContact,
  resetShiftData,
  seedDemoShift,
  updateProjectConfig,
  updateTripPump,
  verifyClearShiftPassword,
  verifyDeleteTransitPassword,
} from '../lib/api';
import type { LiveAppState, ProjectConfig, TripRecord } from '../types/domain';
import { LiveOdometer, WallboardOverlay, WallboardTriggerButton } from './LiveOdometer';
import { LiveClock, LiveElapsedTimer } from './LiveTimers';
import { LiveTransitFlowGraphic } from './LiveTransitFlowGraphic';
import { ControlTowerAnalysis } from './ControlTowerAnalysis';

interface ControlTowerViewProps {
  trips: TripRecord[];
  config: ProjectConfig;
  loading: boolean;
  streamConnected: boolean;
  onNavigateTab: (tab: 'dispatch' | 'ack' | 'unload') => void;
  onSyncState: (state: LiveAppState) => void;
  onLockTower?: () => void;
}

type StatusFilter = 'ACTIVE' | 'IN_TRANSIT' | 'OVERDUE' | 'ARRIVED' | 'COMPLETED' | 'ALL';

function parseIsoMs(iso: string | null): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

export function ControlTowerView({
  trips,
  config,
  loading,
  streamConnected,
  onNavigateTab,
  onSyncState,
  onLockTower,
}: ControlTowerViewProps) {
  const [slaTickMs, setSlaTickMs] = useState(() => Date.now());
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [plantFilter, setPlantFilter] = useState<string>('ALL');
  const [zoneFilter, setZoneFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleTripLimit, setVisibleTripLimit] = useState(50);
  const [wallboardOpen, setWallboardOpen] = useState(false);
  const [towerView, setTowerView] = useState<'overview' | 'analysis'>('overview');

  const [seeding, setSeeding] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [showClearModal, setShowClearModal] = useState(false);
  const [clearPassword, setClearPassword] = useState('');
  const [showClearPassword, setShowClearPassword] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
  const [deleteTransitSearch, setDeleteTransitSearch] = useState('');
  const [tripToDelete, setTripToDelete] = useState<TripRecord | null>(null);
  const [deleteTransitPassword, setDeleteTransitPassword] = useState('');
  const [showDeleteTransitPassword, setShowDeleteTransitPassword] = useState(false);
  const [deletingTransit, setDeletingTransit] = useState(false);
  const [deleteTransitError, setDeleteTransitError] = useState<string | null>(null);
  const [deleteTransitNotice, setDeleteTransitNotice] = useState<string | null>(null);
  const [busyTripId, setBusyTripId] = useState<string | null>(null);
  const [issuePumpChoice, setIssuePumpChoice] = useState<Record<string, string>>({});
  const [rowPumpChoice, setRowPumpChoice] = useState<Record<string, string>>({});
  const [bannerError, setBannerError] = useState<string | null>(null);

  const [contactCache, setContactCache] = useState<Record<string, string | null>>({});
  const [loadingContactId, setLoadingContactId] = useState<string | null>(null);

  const [showSlaModal, setShowSlaModal] = useState(false);
  const [draftName, setDraftName] = useState(config.projectName);
  const [draftTarget, setDraftTarget] = useState(String(config.targetVolumeM3));
  const [draftWarn, setDraftWarn] = useState(String(config.warningMinutes));
  const [draftOverdue, setDraftOverdue] = useState(String(config.overdueMinutes));
  const [savingSla, setSavingSla] = useState(false);
  const [slaError, setSlaError] = useState<string | null>(null);

  const hasLiveTimers = useMemo(
    () => trips.some((t) => t.status !== 'COMPLETED'),
    [trips],
  );

  useEffect(() => {
    if (!hasLiveTimers) return;
    const timer = window.setInterval(() => {
      setSlaTickMs(Date.now());
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [hasLiveTimers]);

  useEffect(() => {
    setVisibleTripLimit(50);
  }, [statusFilter, plantFilter, zoneFilter, searchQuery]);

  useEffect(() => {
    setDraftName(config.projectName);
    setDraftTarget(String(config.targetVolumeM3));
    setDraftWarn(String(config.warningMinutes));
    setDraftOverdue(String(config.overdueMinutes));
  }, [config]);

  const warningMs = config.warningMinutes * 60_000;
  const overdueMs = config.overdueMinutes * 60_000;

  const parsedBaseTrips = useMemo(() => {
    return trips.map((trip) => {
      const dispatchMs = parseIsoMs(trip.dispatchedAt) ?? Date.now();
      const arrivedMs = parseIsoMs(trip.arrivedAt);
      const completedMs = parseIsoMs(trip.completedAt);

      let staticTransitMs = 0;
      if (trip.status !== 'IN_TRANSIT' && arrivedMs !== null) {
        staticTransitMs = Math.max(0, arrivedMs - dispatchMs);
      }

      let staticUnloadingMs = 0;
      if (trip.status === 'COMPLETED' && arrivedMs !== null && completedMs !== null) {
        staticUnloadingMs = Math.max(0, completedMs - arrivedMs);
      }

      const staticSlaRatio = Math.min(100, (staticTransitMs / Math.max(1, overdueMs)) * 100);
      const searchText = `${trip.tmNumber} ${trip.tripCode} ${trip.batchNumber} ${trip.plantId} ${trip.plantName} ${trip.pumpName} ${trip.zone} ${trip.unloadingPointId} ${trip.unloadingPointName}`.toLowerCase();

      return {
        ...trip,
        dispatchMs,
        arrivedMs,
        transitMs: staticTransitMs,
        unloadingMs: staticUnloadingMs,
        isOverdue: false,
        isWarning: false,
        overdueByMin: 0,
        slaRatio: staticSlaRatio,
        searchText,
      };
    });
  }, [trips, overdueMs]);

  const enrichedTrips = useMemo(() => {
    const effectiveNowMs = Math.max(slaTickMs, Date.now());
    return parsedBaseTrips.map((trip) => {
      if (trip.status === 'COMPLETED') {
        return trip;
      }

      const transitMs =
        trip.status === 'IN_TRANSIT'
          ? Math.max(0, effectiveNowMs - trip.dispatchMs)
          : trip.transitMs;

      const unloadingMs =
        trip.status === 'ARRIVED' && trip.arrivedMs !== null
          ? Math.max(0, effectiveNowMs - trip.arrivedMs)
          : trip.unloadingMs;

      const isOverdue = trip.status === 'IN_TRANSIT' && transitMs >= overdueMs;
      const isWarning = trip.status === 'IN_TRANSIT' && !isOverdue && transitMs >= warningMs;
      const overdueByMin = isOverdue ? Math.floor((transitMs - overdueMs) / 60_000) : 0;
      const slaRatio = Math.min(100, (transitMs / Math.max(1, overdueMs)) * 100);

      return {
        ...trip,
        transitMs,
        unloadingMs,
        isOverdue,
        isWarning,
        overdueByMin,
        slaRatio,
      };
    });
  }, [parsedBaseTrips, slaTickMs, warningMs, overdueMs]);

  const metrics = useMemo(() => {
    let completedM3 = 0;
    let inTransitM3 = 0;
    let arrivedM3 = 0;
    let inTransitCount = 0;
    let arrivedCount = 0;
    let completedCount = 0;
    let overdueCount = 0;

    for (const t of enrichedTrips) {
      if (t.status === 'COMPLETED') {
        completedM3 += t.quantityM3;
        completedCount += 1;
      } else if (t.status === 'IN_TRANSIT') {
        inTransitM3 += t.quantityM3;
        inTransitCount += 1;
        if (t.isOverdue) overdueCount += 1;
      } else if (t.status === 'ARRIVED') {
        arrivedM3 += t.quantityM3;
        arrivedCount += 1;
      }
    }

    const activeM3 = inTransitM3 + arrivedM3;
    const totalDispatchedM3 = completedM3 + activeM3;
    const totalTripsCount = inTransitCount + arrivedCount + completedCount;
    const progressPct = Math.min(100, (completedM3 / Math.max(1, config.targetVolumeM3)) * 100);
    const committedPct = Math.min(
      100,
      ((completedM3 + activeM3) / Math.max(1, config.targetVolumeM3)) * 100,
    );

    return {
      completedM3,
      inTransitM3,
      arrivedM3,
      activeM3,
      totalDispatchedM3,
      totalTripsCount,
      inTransitCount,
      arrivedCount,
      completedCount,
      overdueCount,
      remainingM3: Math.max(0, config.targetVolumeM3 - completedM3),
      progressPct,
      committedPct,
    };
  }, [enrichedTrips, config.targetVolumeM3]);

  const filteredTrips = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return enrichedTrips
      .filter((t) => {
        if (statusFilter === 'ACTIVE' && t.status === 'COMPLETED') return false;
        if (statusFilter === 'IN_TRANSIT' && t.status !== 'IN_TRANSIT') return false;
        if (statusFilter === 'OVERDUE' && !t.isOverdue) return false;
        if (statusFilter === 'ARRIVED' && t.status !== 'ARRIVED') return false;
        if (statusFilter === 'COMPLETED' && t.status !== 'COMPLETED') return false;
        if (plantFilter !== 'ALL' && t.plantId !== plantFilter) return false;
        if (zoneFilter !== 'ALL' && t.zone !== zoneFilter) return false;
        if (q && !t.searchText.includes(q)) return false;
        return true;
      })
      .sort((a, b) => {
        if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
        const rank = (s: TripRecord['status']) =>
          s === 'IN_TRANSIT' ? 0 : s === 'ARRIVED' ? 1 : 2;
        if (rank(a.status) !== rank(b.status)) return rank(a.status) - rank(b.status);
        return b.dispatchMs - a.dispatchMs;
      });
  }, [enrichedTrips, statusFilter, plantFilter, zoneFilter, searchQuery]);

  const visibleTrips = useMemo(
    () => filteredTrips.slice(0, visibleTripLimit),
    [filteredTrips, visibleTripLimit],
  );

  const { plantStats, zoneStats, unassignedZoneStats } = useMemo(() => {
    const plantBuckets = new Map<
      string,
      { dispatchedTrips: number; inTransit: number; totalM3: number }
    >();
    const pumpBuckets = new Map<
      string,
      {
        activeOnPump: TripRecord[];
        pumpUnloadingM3: number;
        pumpCompletedTrips: number;
        pumpPlacedM3: number;
      }
    >();
    const zoneBuckets = new Map<
      string,
      {
        unloadingNow: number;
        unloadingM3: number;
        completedTrips: number;
        receivedM3: number;
        activeMixers: TripRecord[];
      }
    >();
    const unassigned = {
      unloadingNow: 0,
      unloadingM3: 0,
      completedTrips: 0,
      receivedM3: 0,
    };

    for (const t of trips) {
      let pBucket = plantBuckets.get(t.plantId);
      if (!pBucket) {
        pBucket = { dispatchedTrips: 0, inTransit: 0, totalM3: 0 };
        plantBuckets.set(t.plantId, pBucket);
      }
      pBucket.dispatchedTrips += 1;
      pBucket.totalM3 += t.quantityM3;
      if (t.status === 'IN_TRANSIT') pBucket.inTransit += 1;

      if (t.pumpId) {
        let pmBucket = pumpBuckets.get(t.pumpId);
        if (!pmBucket) {
          pmBucket = {
            activeOnPump: [],
            pumpUnloadingM3: 0,
            pumpCompletedTrips: 0,
            pumpPlacedM3: 0,
          };
          pumpBuckets.set(t.pumpId, pmBucket);
        }
        if (t.status === 'ARRIVED') {
          pmBucket.activeOnPump.push(t);
          pmBucket.pumpUnloadingM3 += t.quantityM3;
        } else if (t.status === 'COMPLETED') {
          pmBucket.pumpCompletedTrips += 1;
          pmBucket.pumpPlacedM3 += t.quantityM3;
        }
      }

      if (t.zone) {
        let zBucket = zoneBuckets.get(t.zone);
        if (!zBucket) {
          zBucket = {
            unloadingNow: 0,
            unloadingM3: 0,
            completedTrips: 0,
            receivedM3: 0,
            activeMixers: [],
          };
          zoneBuckets.set(t.zone, zBucket);
        }
        if (t.status === 'ARRIVED') {
          zBucket.unloadingNow += 1;
          zBucket.unloadingM3 += t.quantityM3;
          zBucket.activeMixers.push(t);
        } else if (t.status === 'COMPLETED') {
          zBucket.completedTrips += 1;
          zBucket.receivedM3 += t.quantityM3;
        }
      } else {
        if (t.status === 'ARRIVED') {
          unassigned.unloadingNow += 1;
          unassigned.unloadingM3 += t.quantityM3;
        } else if (t.status === 'COMPLETED') {
          unassigned.completedTrips += 1;
          unassigned.receivedM3 += t.quantityM3;
        }
      }
    }

    const pRows = RMX_PLANTS.map((plant) => {
      const b = plantBuckets.get(plant.id);
      return {
        ...plant,
        dispatchedTrips: b?.dispatchedTrips ?? 0,
        inTransit: b?.inTransit ?? 0,
        totalM3: b?.totalM3 ?? 0,
      };
    });
    const maxPlantM3 = Math.max(1, ...pRows.map((r) => r.totalM3));
    const computedPlants = pRows.map((r) => ({ ...r, sharePct: (r.totalM3 / maxPlantM3) * 100 }));

    const zRows = UNLOADING_ZONES.map((zoneMeta) => {
      const zb = zoneBuckets.get(zoneMeta.id);
      const zonePumps = getPumpsByZone(zoneMeta.id).map((pump) => {
        const pb = pumpBuckets.get(pump.id);
        return {
          ...pump,
          activeOnPump: pb?.activeOnPump ?? [],
          pumpUnloadingM3: pb?.pumpUnloadingM3 ?? 0,
          pumpCompletedTrips: pb?.pumpCompletedTrips ?? 0,
          pumpPlacedM3: pb?.pumpPlacedM3 ?? 0,
        };
      });
      const activePumpCount = zonePumps.filter((p) => p.activeOnPump.length > 0).length;
      return {
        ...zoneMeta,
        unloadingNow: zb?.unloadingNow ?? 0,
        unloadingM3: zb?.unloadingM3 ?? 0,
        completedTrips: zb?.completedTrips ?? 0,
        receivedM3: zb?.receivedM3 ?? 0,
        activeMixers: zb?.activeMixers ?? [],
        activePumpCount,
        pumps: zonePumps,
      };
    });
    const maxZonePlacedM3 = Math.max(1, ...zRows.map((r) => r.receivedM3));
    const computedZones = zRows.map((r) => ({
      ...r,
      sharePct: (r.receivedM3 / maxZonePlacedM3) * 100,
    }));

    return {
      plantStats: computedPlants,
      zoneStats: computedZones,
      unassignedZoneStats: unassigned,
    };
  }, [trips]);

  const issueLists = useMemo(() => {
    const overdue = enrichedTrips
      .filter((t) => t.isOverdue)
      .sort((a, b) => b.transitMs - a.transitMs);
    const watch = enrichedTrips
      .filter((t) => t.isWarning)
      .sort((a, b) => b.transitMs - a.transitMs);
    const busyZones = zoneStats.filter((z) => z.unloadingNow >= 3);
    return {
      overdue,
      watch,
      busyZones,
      totalCount: overdue.length + watch.length + busyZones.length,
    };
  }, [enrichedTrips, zoneStats]);

  const overdueTripIds = useMemo(() => {
    const ids = new Set<string>();
    for (const t of enrichedTrips) {
      if (t.isOverdue) ids.add(t.id);
    }
    return ids;
  }, [enrichedTrips]);

  const inTransitTripsForRemoval = useMemo(() => {
    const needle = deleteTransitSearch.trim().toLowerCase();
    return enrichedTrips
      .filter((t) => {
        if (t.status !== 'IN_TRANSIT') return false;
        if (!needle) return true;
        return t.searchText.includes(needle);
      })
      .sort((a, b) => a.dispatchMs - b.dispatchMs);
  }, [enrichedTrips, deleteTransitSearch]);

  const totalInTransitCount = metrics.inTransitCount;

  const liveActivityFeed = useMemo(() => {
    type ActivityEvent = {
      key: string;
      trip: TripRecord;
      kind: 'DISPATCHED' | 'ARRIVED' | 'COMPLETED';
      atMs: number;
      headline: string;
      detail: string;
    };
    const recentCandidates =
      trips.length <= 60
        ? trips
        : [...trips]
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .slice(0, 60);

    const events: ActivityEvent[] = [];
    for (const trip of recentCandidates) {
      const dispMs = parseIsoMs(trip.dispatchedAt);
      if (dispMs !== null) {
        const batchTemp = [
          trip.batchNumber ? `Batch ${trip.batchNumber}` : '',
          trip.temperatureC !== null ? `${trip.temperatureC.toFixed(1)}°C` : '',
        ]
          .filter(Boolean)
          .join(' · ');
        events.push({
          key: `${trip.id}-disp`,
          trip,
          kind: 'DISPATCHED',
          atMs: dispMs,
          headline: `${trip.tmNumber} dispatched from ${trip.plantId}`,
          detail: `${trip.quantityM3.toFixed(1)} m³${batchTemp ? ` · ${batchTemp}` : ''} · ${trip.plantName}${trip.notes ? ` · ${trip.notes}` : ''}`,
        });
      }
      const arrMs = parseIsoMs(trip.arrivedAt);
      if (arrMs !== null) {
        const pumpTag = trip.pumpName ? `${trip.pumpName} (${trip.zone} Zone)` : trip.unloadingPointName;
        events.push({
          key: `${trip.id}-arr`,
          trip,
          kind: 'ARRIVED',
          atMs: arrMs,
          headline: `${trip.tmNumber} unloading at ${pumpTag}`,
          detail: `${trip.quantityM3.toFixed(1)} m³ unloading · ${trip.unloadingPointName}`,
        });
      }
      const compMs = parseIsoMs(trip.completedAt);
      if (compMs !== null) {
        const pumpTag = trip.pumpName ? `${trip.pumpName} (${trip.zone} Zone)` : trip.unloadingPointName;
        events.push({
          key: `${trip.id}-comp`,
          trip,
          kind: 'COMPLETED',
          atMs: compMs,
          headline: `${trip.tmNumber} placed ${trip.quantityM3.toFixed(1)} m³`,
          detail: `Closed at ${pumpTag} · Mixer released`,
        });
      }
    }
    return events.sort((a, b) => b.atMs - a.atMs).slice(0, 14);
  }, [trips]);

  const handleRevealContact = async (tripId: string) => {
    if (contactCache[tripId] !== undefined) return;
    setLoadingContactId(tripId);
    try {
      const mobile = await fetchDriverContact(tripId);
      setContactCache((prev) => ({ ...prev, [tripId]: mobile || 'Not recorded' }));
    } catch {
      setContactCache((prev) => ({ ...prev, [tripId]: 'Unavailable' }));
    } finally {
      setLoadingContactId(null);
    }
  };

  const handleSeedDemo = async () => {
    setSeeding(true);
    setBannerError(null);
    try {
      const nextState = await seedDemoShift();
      onSyncState(nextState);
    } catch (err) {
      const e = err as Error;
      setBannerError(e.message || 'Unable to load demo shift.');
    } finally {
      setSeeding(false);
    }
  };

  const openClearShiftModal = () => {
    setClearPassword('');
    setShowClearPassword(false);
    setClearError(null);
    setShowClearModal(true);
  };

  const closeClearShiftModal = () => {
    if (resetting) return;
    setShowClearModal(false);
    setClearPassword('');
    setShowClearPassword(false);
    setClearError(null);
  };

  const handleResetShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clearPassword) {
      setClearError('Enter the administrator password to clear the shift.');
      return;
    }
    setResetting(true);
    setClearError(null);
    setBannerError(null);
    try {
      await verifyClearShiftPassword(clearPassword);
      const nextState = await resetShiftData();
      onSyncState(nextState);
      setStatusFilter('ALL');
      setPlantFilter('ALL');
      setZoneFilter('ALL');
      setSearchQuery('');
      setContactCache({});
      setIssuePumpChoice({});
      setRowPumpChoice({});
      setShowClearModal(false);
      setClearPassword('');
      setShowClearPassword(false);
    } catch (err) {
      const e2 = err as Error;
      setClearError(e2.message || 'Unable to clear shift.');
    } finally {
      setResetting(false);
    }
  };

  const openDeleteTransitModal = (trip: TripRecord) => {
    setTripToDelete(trip);
    setDeleteTransitPassword('');
    setShowDeleteTransitPassword(false);
    setDeleteTransitError(null);
  };

  const closeDeleteTransitModal = () => {
    if (deletingTransit) return;
    setTripToDelete(null);
    setDeleteTransitPassword('');
    setShowDeleteTransitPassword(false);
    setDeleteTransitError(null);
  };

  const handleConfirmDeleteInTransit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tripToDelete) return;
    if (!deleteTransitPassword.trim()) {
      setDeleteTransitError('Enter the password to delete this in-transit TM.');
      return;
    }

    setDeletingTransit(true);
    setDeleteTransitError(null);
    setBannerError(null);
    try {
      await verifyDeleteTransitPassword(deleteTransitPassword);
      const result = await deleteInTransitTrip(tripToDelete.id);
      setDeleteTransitNotice(
        `Deleted ${result.tmNumber} (${result.tripId}) from transit${
          result.mixerReleased ? ' and released TM back to Available.' : '.'
        }`,
      );
      setTripToDelete(null);
      setDeleteTransitPassword('');
      setShowDeleteTransitPassword(false);
    } catch (err) {
      const e2 = err as Error;
      setDeleteTransitError(e2.message || 'Unable to delete in-transit trip.');
    } finally {
      setDeletingTransit(false);
    }
  };

  const handleQuickArrive = async (trip: TripRecord, pointId: string, pumpId: string) => {
    setBusyTripId(trip.id);
    setBannerError(null);
    try {
      const result = await acknowledgeArrival({
        tripId: trip.id,
        pointId,
        pumpId,
        receiverName: 'Control Tower',
      });
      if (result.state) {
        onSyncState(result.state);
      }
    } catch (err) {
      const e = err as Error;
      setBannerError(e.message || 'Unable to acknowledge arrival.');
    } finally {
      setBusyTripId(null);
    }
  };

  const handleQuickSwitchPump = async (trip: TripRecord, pumpId: string) => {
    setBusyTripId(trip.id);
    setBannerError(null);
    try {
      await updateTripPump(trip.id, pumpId);
    } catch (err) {
      const e = err as Error;
      setBannerError(e.message || 'Unable to switch unloading pump.');
    } finally {
      setBusyTripId(null);
    }
  };

  const handleQuickComplete = async (trip: TripRecord) => {
    setBusyTripId(trip.id);
    setBannerError(null);
    try {
      const result = await completeUnloading(trip.id);
      if (result.state) {
        onSyncState(result.state);
      }
    } catch (err) {
      const e = err as Error;
      setBannerError(e.message || 'Unable to complete unloading.');
    } finally {
      setBusyTripId(null);
    }
  };

  const handleSaveSla = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSla(true);
    setSlaError(null);
    try {
      const result = await updateProjectConfig({
        projectName: draftName,
        targetVolumeM3: Number(draftTarget),
        warningMinutes: Number(draftWarn),
        overdueMinutes: Number(draftOverdue),
      });
      if (result.state) {
        onSyncState(result.state);
      }
      setShowSlaModal(false);
    } catch (err) {
      const e2 = err as Error;
      setSlaError(e2.message || 'Failed to update settings.');
    } finally {
      setSavingSla(false);
    }
  };

  const handleExportCsv = () => {
    const header = [
      'Trip ID',
      'TM Number',
      'Status',
      'RMX Plant',
      'Quantity (m3)',
      'Batch No',
      'Temp (C)',
      'Dispatched At',
      'Unloading Point',
      'Pump',
      'Zone',
      'Arrived At',
      'Completed At',
      'Notes',
    ];
    const rows = filteredTrips.map((t) => [
      t.tripCode,
      t.tmNumber,
      t.isOverdue ? 'OVERDUE' : t.status,
      `${t.plantId} ${t.plantName}`,
      t.quantityM3.toFixed(2),
      t.batchNumber || '',
      t.temperatureC !== null ? t.temperatureC.toFixed(1) : '',
      t.dispatchedAt,
      t.unloadingPointId ? `${t.unloadingPointId} ${t.unloadingPointName}` : '',
      t.pumpName || '',
      t.zone || '',
      t.arrivedAt || '',
      t.completedAt || '',
      t.notes.replace(/"/g, '""'),
    ]);
    const csv = [header, ...rows].map((r) => r.map((c) => `"${c}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `adani-mixflow-trips-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const quarterVol = config.targetVolumeM3 / 4;

  return (
    <div className="space-y-6">
      {/* Dominant Focal Anchor: Adani Cement Executive Pour Command Hero & Live Rolling Display */}
      <section className="relative bg-[#071936] text-blue-50 rounded-lg border border-[#14305c] overflow-hidden shadow-sm">
        {/* Bespoke Twilight Batching Plant & Transit Mixer Photography with Measured Navy Contrast Scrim */}
        <img
          src="/src/assets/images/adani_pour_hero_1796709447164.jpg"
          alt="Concrete batching plant and transit mixer fleet staged for continuous concrete pour"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover object-center opacity-45 pointer-events-none select-none"
        />
        <div
          className="absolute inset-0 bg-gradient-to-r from-[#071936]/96 via-[#071936]/88 to-[#071936]/68 pointer-events-none"
          aria-hidden="true"
        />

        {/* Signature Adani Tricolor Spectrum Accent */}
        <div className="relative z-10 h-[3px] w-full bg-adani-spectrum" aria-hidden="true" />

        <div className="relative z-10 p-5 sm:p-7 space-y-6">
          {/* Header Row */}
          <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-blue-200/80">
                <span className="inline-flex items-center gap-1.5 text-white font-semibold">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      streamConnected ? 'bg-emerald-400' : 'bg-amber-400'
                    }`}
                    aria-hidden="true"
                  />
                  <span>{streamConnected ? 'Shared Live Sync' : 'Reconnecting'}</span>
                </span>
                <span aria-hidden="true">·</span>
                <LiveClock className="font-mono text-sky-300 tabular-nums font-medium" />
                <span aria-hidden="true">·</span>
                <span>Transit SLA {config.overdueMinutes} min</span>
                <span aria-hidden="true">·</span>
                <span>Everyone Sees Live Updates</span>
              </div>
              <h1 className="text-xl sm:text-2xl lg:text-[26px] font-bold text-white tracking-[-0.025em] leading-tight">
                {config.projectName}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {trips.length === 0 && !loading && (
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.97 }}
                  onClick={handleSeedDemo}
                  disabled={seeding}
                  className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-white bg-adani-spectrum hover:brightness-110 rounded-md transition-all duration-150 flex items-center gap-1.5 whitespace-nowrap cursor-pointer shadow-xs"
                >
                  <Database className="w-3.5 h-3.5" />
                  <span>{seeding ? 'Loading Shift...' : 'Load Demo Shift'}</span>
                </motion.button>
              )}
              <WallboardTriggerButton onClick={() => setWallboardOpen(true)} />
              <button
                type="button"
                onClick={handleExportCsv}
                className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium text-blue-100 bg-[#0b2349]/80 border border-white/15 hover:bg-[#103063] rounded-md transition-colors duration-150 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export CSV</span>
              </button>
              <button
                type="button"
                onClick={() => setShowSlaModal(true)}
                className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium text-blue-100 bg-[#0b2349]/80 border border-white/15 hover:bg-[#103063] rounded-md transition-colors duration-150 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>SLA &amp; Target</span>
              </button>
              {trips.length > 0 && (
                <button
                  type="button"
                  onClick={openClearShiftModal}
                  className="min-h-[38px] px-3 py-1.5 text-xs font-medium text-blue-200/80 hover:text-rose-300 transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>Clear Shift</span>
                </button>
              )}
              {onLockTower && (
                <button
                  type="button"
                  onClick={onLockTower}
                  className="min-h-[38px] px-3 py-1.5 text-xs font-medium text-blue-200/85 bg-[#0b2349]/70 border border-white/15 hover:bg-[#103063] hover:text-white rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>Lock Tower</span>
                </button>
              )}
            </div>
          </div>

          {bannerError && (
            <div className="p-3 bg-rose-950/80 border border-rose-500/40 rounded-md text-xs text-rose-100">
              {bannerError}
            </div>
          )}

          {/* Animated Rolling-Digit Live Qty + Total Unloaded Qty Command Display */}
          <div className="space-y-4">
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 xl:items-end">
              {/* Primary Anchor: Total Unloaded Qty */}
              <div className="xl:col-span-6 space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-emerald-300">
                  Total Unloaded Qty (Completed on Site)
                </div>
                <div className="flex flex-wrap items-baseline gap-3">
                  <LiveOdometer
                    value={metrics.completedM3}
                    decimals={1}
                    minIntegerDigits={5}
                    mechanicalCells
                    className="text-3xl sm:text-4xl lg:text-[42px] font-bold text-white tracking-tight"
                  />
                  <span className="text-sm text-blue-200/85">
                    m³ unloaded of{' '}
                    <strong className="font-mono text-white tabular-nums">
                      {config.targetVolumeM3.toLocaleString()} m³
                    </strong>
                  </span>
                </div>
              </div>

              {/* Secondary Anchor: Live Dispatched Qty (All Active + Completed Loads) */}
              <div className="xl:col-span-6 flex flex-col sm:flex-row sm:items-end xl:justify-end gap-4">
                <div className="bg-[#0b2349]/75 border border-white/15 rounded-md px-4 py-3 space-y-1">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-sky-300">
                    Live Dispatched Qty (Total Entered)
                  </div>
                  <div className="flex items-baseline gap-2.5">
                    <LiveOdometer
                      value={metrics.totalDispatchedM3}
                      decimals={1}
                      minIntegerDigits={5}
                      mechanicalCells
                      className="text-2xl sm:text-3xl font-bold text-sky-300 tracking-tight"
                    />
                    <span className="text-xs font-mono text-blue-200/85 tabular-nums">
                      m³ ({metrics.totalTripsCount} {metrics.totalTripsCount === 1 ? 'load' : 'loads'})
                    </span>
                  </div>
                </div>

                <div className="flex flex-col gap-1 text-xs font-mono tabular-nums text-blue-200/85 pb-0.5">
                  <span className="inline-flex items-baseline gap-1">
                    <LiveOdometer
                      value={metrics.progressPct}
                      decimals={2}
                      useGrouping={false}
                      className="text-white font-bold"
                    />
                    <strong className="text-white">%</strong>
                    <span>total unloaded</span>
                  </span>
                  <span className="inline-flex items-baseline gap-1">
                    <strong className="text-sky-300">+</strong>
                    <LiveOdometer
                      value={metrics.activeM3}
                      decimals={1}
                      className="text-sky-300 font-bold"
                    />
                    <strong className="text-sky-300">m³</strong>
                    <span>active in pipeline</span>
                  </span>
                  <span className="inline-flex items-baseline gap-1">
                    <LiveOdometer
                      value={metrics.remainingM3}
                      decimals={1}
                      className="text-blue-100 font-semibold"
                    />
                    <span>m³ remaining</span>
                  </span>
                </div>
              </div>
            </div>

            {/* Dual-Layer Precision Track with Adani Spectrum Fill & Animated Pipeline Hatch */}
            <div className="space-y-1.5">
              <div className="w-full h-4 bg-[#0d2752]/90 border border-white/10 rounded-[5px] overflow-hidden relative">
                {metrics.activeM3 > 0 && (
                  <motion.div
                    initial={false}
                    animate={{ width: `${Math.max(metrics.committedPct, 1.8)}%` }}
                    transition={{ duration: 0.48, ease: [0.16, 1, 0.3, 1] }}
                    className="h-full bg-pipeline-hatch absolute left-0 top-0"
                  />
                )}
                <motion.div
                  initial={false}
                  animate={{ width: `${metrics.progressPct}%` }}
                  transition={{ duration: 0.48, ease: [0.16, 1, 0.3, 1] }}
                  className="h-full bg-adani-spectrum absolute left-0 top-0"
                />
                <div className="absolute inset-0 grid grid-cols-4 pointer-events-none">
                  <div className="border-r border-[#071936]/55" />
                  <div className="border-r border-[#071936]/55" />
                  <div className="border-r border-[#071936]/55" />
                  <div />
                </div>
              </div>

              <div className="flex items-center justify-between font-mono text-[10.5px] text-blue-200/65 tabular-nums">
                <span>0 m³</span>
                <span className="hidden sm:inline">
                  {Math.round(quarterVol).toLocaleString()} m³
                </span>
                <span>{Math.round(quarterVol * 2).toLocaleString()} m³</span>
                <span className="hidden sm:inline">
                  {Math.round(quarterVol * 3).toLocaleString()} m³
                </span>
                <span>{config.targetVolumeM3.toLocaleString()} m³</span>
              </div>
            </div>
          </div>
        </div>

        {/* 4-Column Animated Rolling Live Qty & Telemetry Strip */}
        <div className="relative z-10 grid grid-cols-2 lg:grid-cols-4 border-t border-white/12 divide-y lg:divide-y-0 divide-x divide-white/12 bg-[#06142c]/92 backdrop-blur-xs">
          <div className="px-5 py-4">
            <div className="text-[11.5px] font-medium text-blue-200/75">In Transit Qty</div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <span className="inline-flex items-baseline gap-1 text-2xl font-bold text-sky-300">
                <LiveOdometer value={metrics.inTransitM3} decimals={1} />
                <span className="font-mono text-xs font-semibold">m³</span>
              </span>
              <span className="font-mono text-xs text-blue-200/80 tabular-nums inline-flex items-baseline gap-1">
                <LiveOdometer value={metrics.inTransitCount} />
                <span>{metrics.inTransitCount === 1 ? 'TM' : 'TMs'}</span>
              </span>
            </div>
          </div>

          <div className="px-5 py-4">
            <div className="text-[11.5px] font-medium text-blue-200/75">Waiting at Site Qty</div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <span className="inline-flex items-baseline gap-1 text-2xl font-bold text-purple-300">
                <LiveOdometer value={metrics.arrivedM3} decimals={1} />
                <span className="font-mono text-xs font-semibold">m³</span>
              </span>
              <span className="font-mono text-xs text-blue-200/80 tabular-nums inline-flex items-baseline gap-1">
                <LiveOdometer value={metrics.arrivedCount} />
                <span>{metrics.arrivedCount === 1 ? 'TM' : 'TMs'}</span>
              </span>
            </div>
          </div>

          <div className="px-5 py-4">
            <div className="text-[11.5px] font-medium text-emerald-200/85">Total Unloaded Qty</div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <span className="inline-flex items-baseline gap-1 text-2xl font-bold text-emerald-400">
                <LiveOdometer value={metrics.completedM3} decimals={1} />
                <span className="font-mono text-xs font-semibold">m³</span>
              </span>
              <span className="font-mono text-xs text-blue-200/80 tabular-nums inline-flex items-baseline gap-1">
                <LiveOdometer value={metrics.completedCount} />
                <span>done</span>
              </span>
            </div>
          </div>

          <div
            className={`px-5 py-4 transition-colors ${
              metrics.overdueCount > 0 ? 'bg-[#bd3861]/22' : ''
            }`}
          >
            <div className="text-[11.5px] font-medium text-blue-200/75">
              Overdue (&ge;{config.overdueMinutes}m)
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <LiveOdometer
                value={metrics.overdueCount}
                className={`text-2xl font-bold ${
                  metrics.overdueCount > 0 ? 'text-rose-300' : 'text-white'
                }`}
              />
              <span
                className={`text-xs font-medium ${
                  metrics.overdueCount > 0 ? 'text-rose-200' : 'text-blue-300/65'
                }`}
              >
                {metrics.overdueCount > 0 ? 'Past SLA' : 'Within SLA'}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Control Tower Sub-Navigation: Live Overview / Analysis */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Control Tower view"
          className="inline-flex items-center gap-1 p-1 bg-white border border-[#dce4f0] rounded-lg shadow-2xs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={towerView === 'overview'}
            onClick={() => setTowerView('overview')}
            className={`min-h-[38px] px-4 py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              towerView === 'overview'
                ? 'bg-[#071936] text-white shadow-2xs'
                : 'text-slate-600 hover:text-[#071936] hover:bg-[#f3f6fb]'
            }`}
          >
            <LayoutDashboard className="w-3.5 h-3.5" />
            <span>Live Overview</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={towerView === 'analysis'}
            onClick={() => setTowerView('analysis')}
            className={`min-h-[38px] px-4 py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              towerView === 'analysis'
                ? 'bg-[#071936] text-white shadow-2xs'
                : 'text-slate-600 hover:text-[#071936] hover:bg-[#f3f6fb]'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>Analysis</span>
          </button>
        </div>

        {towerView === 'analysis' && (
          <div className="text-xs text-slate-500">
            Compiled hourly dispatch trends &amp; plant-wise performance across{' '}
            <span className="font-mono font-semibold text-[#071936] tabular-nums">
              {trips.length}
            </span>{' '}
            {trips.length === 1 ? 'trip' : 'trips'}
          </div>
        )}
      </div>

      {towerView === 'analysis' ? (
        <ControlTowerAnalysis
          trips={trips}
          config={config}
          onSelectPlantInOverview={(plantId) => {
            setPlantFilter(plantId);
            setStatusFilter('ALL');
            setTowerView('overview');
          }}
        />
      ) : (
        <>
      {/* Overdue Alert Strip (Animated Entrance) */}
      <AnimatePresence>
        {metrics.overdueCount > 0 && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="bg-rose-50 border border-rose-200 rounded-lg px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
          >
            <div className="flex items-start sm:items-center gap-3">
              <AlertTriangle className="w-4 h-4 text-[#bd3861] shrink-0 mt-0.5 sm:mt-0" />
              <div className="text-sm text-rose-950">
                <strong>
                  {metrics.overdueCount} transit{' '}
                  {metrics.overdueCount === 1 ? 'mixer has' : 'mixers have'} exceeded the{' '}
                  {config.overdueMinutes}-minute workability SLA.
                </strong>{' '}
                Highlighted at the top of the dispatch board below.
              </div>
            </div>
            <button
              type="button"
              onClick={() => setStatusFilter('OVERDUE')}
              className="min-h-[36px] px-3.5 py-1.5 text-xs font-semibold text-[#bd3861] bg-white border border-rose-300 rounded-md hover:bg-rose-100/70 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Isolate Overdue ({metrics.overdueCount})
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Interactive Live Concrete Supply Corridor + Continuous Pour Monolith Digital Twin */}
      <LiveTransitFlowGraphic
        trips={enrichedTrips}
        targetVolumeM3={config.targetVolumeM3}
        completedM3={metrics.completedM3}
        activeM3={metrics.activeM3}
        selectedPlantFilter={plantFilter}
        selectedZoneFilter={zoneFilter}
        onSelectPlant={(id) => setPlantFilter(plantFilter === id ? 'ALL' : id)}
        onSelectZone={(z) => setZoneFilter(zoneFilter === z ? 'ALL' : z)}
        onAcknowledgeArrival={handleQuickArrive}
        onCompleteUnloading={handleQuickComplete}
        onUpdateTripPump={handleQuickSwitchPump}
        onRevealContact={handleRevealContact}
        contactCache={contactCache}
        busyTripId={busyTripId}
      />

      {/* Zone-Wise Unloading & Pending After Acknowledge (SOUTH, EAST, NORTH across 11 Pumps) */}
      <section className="bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
        <div className="px-5 py-4 border-b border-[#dce4f0] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-[#071936]">
              Zone-Wise Pending to Unload (After Acknowledge) &amp; Pump Status
            </h2>
            <p className="text-xs text-slate-500">
              Live vehicles acknowledged and waiting to complete unloading per zone (SOUTH · EAST ·
              NORTH) — click a zone card to filter the ledger
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <span className="px-3 py-1.5 rounded-md bg-purple-50 border border-purple-200 font-mono text-xs font-bold text-[#75479c] tabular-nums">
              Pending Unload: {metrics.arrivedCount}{' '}
              {metrics.arrivedCount === 1 ? 'Vehicle' : 'Vehicles'} ({metrics.arrivedM3.toFixed(1)}{' '}
              m³)
            </span>
            {zoneFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setZoneFilter('ALL')}
                className="text-xs font-semibold text-[#0b74b0] hover:text-[#071936] cursor-pointer"
              >
                Show All Zones
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 divide-y lg:divide-y-0 lg:divide-x divide-[#dce4f0]">
          {zoneStats.map((z) => {
            const isSelected = zoneFilter === z.id;
            return (
              <div
                key={z.id}
                onClick={() => setZoneFilter(zoneFilter === z.id ? 'ALL' : z.id)}
                className={`p-5 space-y-3.5 transition-colors cursor-pointer ${
                  isSelected ? 'bg-[#75479c]/10' : 'hover:bg-[#f7faff]'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-[#071936]">
                        {z.id} ZONE
                      </span>
                      <span className="text-xs text-slate-500 font-mono">
                        ({z.pumpRange})
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {z.pumpCount} pumps · {z.activePumpCount} active
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono text-base font-bold text-[#071936] tabular-nums">
                      {z.receivedM3.toFixed(1)}{' '}
                      <span className="text-xs font-normal text-slate-500">m³ placed</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {z.completedTrips} completed
                    </div>
                  </div>
                </div>

                {/* Prominent Zone Pending-to-Unload Counter After Acknowledge */}
                <div
                  className={`px-3.5 py-2.5 rounded-md border flex items-center justify-between gap-2 ${
                    z.unloadingNow > 0
                      ? 'bg-purple-50 border-purple-200'
                      : 'bg-[#f7f9fc] border-[#eaf0f8]'
                  }`}
                >
                  <div>
                    <div className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
                      Pending Unload (Acknowledged)
                    </div>
                    <div
                      className={`font-mono text-lg font-bold tabular-nums leading-tight mt-0.5 ${
                        z.unloadingNow > 0 ? 'text-[#75479c]' : 'text-slate-600'
                      }`}
                    >
                      {z.unloadingNow} {z.unloadingNow === 1 ? 'Vehicle' : 'Vehicles'}
                    </div>
                  </div>
                  <div className="text-right font-mono text-xs font-semibold tabular-nums text-[#071936]">
                    {z.unloadingM3.toFixed(1)} m³
                    <div className="text-[10px] font-normal text-slate-500">waiting to close</div>
                  </div>
                </div>

                {z.activeMixers.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {z.activeMixers.map((tm) => (
                      <span
                        key={tm.id}
                        className="px-2 py-0.5 rounded bg-white border border-purple-200 font-mono text-[10.5px] font-bold text-[#75479c]"
                      >
                        {tm.tmNumber} · {tm.pumpName || 'Pump'}
                      </span>
                    ))}
                  </div>
                )}

                <div className="w-full h-1.5 bg-[#eaf0f8] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-adani-spectrum rounded-full transition-all duration-300"
                    style={{ width: `${z.receivedM3 > 0 ? Math.max(8, z.sharePct) : 0}%` }}
                  />
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  {z.pumps.map((pump) => {
                    const isBusy = pump.activeOnPump.length > 0;
                    return (
                      <div
                        key={pump.id}
                        className={`px-2 py-1.5 rounded-md border text-[11px] ${
                          isBusy
                            ? 'bg-purple-50 border-purple-300 text-[#75479c]'
                            : pump.pumpPlacedM3 > 0
                              ? 'bg-[#f7f9fc] border-[#dce4f0] text-[#071936]'
                              : 'bg-white border-[#eaf0f8] text-slate-500'
                        }`}
                      >
                        <div className="font-mono font-bold truncate">{pump.name}</div>
                        <div className="font-mono text-[10px] truncate tabular-nums">
                          {isBusy
                            ? `${pump.activeOnPump[0].tmNumber.slice(-4)} (${pump.pumpUnloadingM3.toFixed(0)}m³)`
                            : pump.pumpPlacedM3 > 0
                              ? `${pump.pumpPlacedM3.toFixed(1)} m³`
                              : 'Ready'}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {(unassignedZoneStats.unloadingNow > 0 || unassignedZoneStats.completedTrips > 0) && (
          <div className="px-5 py-2.5 border-t border-[#eaf0f8] bg-[#f7f9fc] text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
            <span>Prior shift entries before pump assignment:</span>
            <span className="font-mono font-semibold text-[#071936] tabular-nums">
              {unassignedZoneStats.receivedM3.toFixed(1)} m³ ({unassignedZoneStats.completedTrips}{' '}
              done) · {unassignedZoneStats.unloadingNow} unloading
            </span>
          </div>
        )}
      </section>

      {/* Interactive Issue & SLA Radar + Live Continuous Concrete Activity Feed */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Live Issue & Bottleneck Radar */}
        <section className="xl:col-span-5 bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
          <div className="px-5 py-4 border-b border-[#dce4f0] flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#071936]">Live Issue &amp; SLA Radar</h2>
              <p className="text-xs text-slate-500">
                Real-time workability SLA alerts and zone unloading load
              </p>
            </div>
            <span
              className={`font-mono text-xs font-bold tabular-nums ${
                issueLists.overdue.length > 0
                  ? 'text-[#bd3861]'
                  : issueLists.watch.length > 0
                    ? 'text-amber-700'
                    : 'text-emerald-700'
              }`}
            >
              {issueLists.totalCount > 0 ? `${issueLists.totalCount} active` : 'All nominal'}
            </span>
          </div>

          {issueLists.totalCount === 0 ? (
            <div className="p-6 text-center space-y-3">
              <div className="w-12 h-12 mx-auto rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center">
                <ShieldCheck className="w-5 h-5 text-emerald-700" />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-bold text-[#071936]">
                  Continuous Pour Operating Within SLA
                </div>
                <p className="text-xs text-slate-500 max-w-xs mx-auto">
                  {metrics.inTransitCount > 0 || metrics.arrivedCount > 0
                    ? `All ${metrics.inTransitCount} in-transit mixers and ${metrics.arrivedCount} unloading mixers are inside the ${config.overdueMinutes}-minute workability window.`
                    : 'No delayed loads or unloading bottlenecks detected. Live SLA watch activates automatically on dispatch.'}
                </p>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-[#eaf0f8] max-h-[380px] overflow-y-auto">
              {issueLists.overdue.map((trip) => {
                const chosenPumpId = issuePumpChoice[trip.id] || UNLOADING_PUMPS[0]?.id || 'PUMP-01';
                const cachedContact = contactCache[trip.id];
                return (
                  <div key={`iss-ov-${trip.id}`} className="p-4 bg-rose-50/60 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <AlertTriangle className="w-3.5 h-3.5 text-[#bd3861] shrink-0" />
                          <span className="font-mono text-xs font-bold text-[#071936]">
                            {trip.tmNumber}
                          </span>
                          <span className="text-xs font-bold text-[#bd3861] font-mono tabular-nums">
                            +{trip.overdueByMin}m OVERDUE
                          </span>
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5">
                          <span className="font-mono font-semibold text-[#071936]">
                            {trip.plantId}
                          </span>{' '}
                          · {trip.quantityM3.toFixed(1)} m³ · Elapsed{' '}
                          <LiveElapsedTimer
                            sinceMs={trip.dispatchMs}
                            className="font-mono font-bold text-[#bd3861] tabular-nums"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={chosenPumpId}
                        onChange={(e) =>
                          setIssuePumpChoice((prev) => ({ ...prev, [trip.id]: e.target.value }))
                        }
                        aria-label={`Select unloading pump for ${trip.tmNumber}`}
                        className="min-h-[32px] px-2 py-1 text-xs font-mono font-semibold bg-white border border-rose-200 rounded-md text-[#071936]"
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
                        disabled={busyTripId === trip.id}
                        onClick={() =>
                          void handleQuickArrive(
                            trip,
                            UNLOADING_POINTS[0]?.id || 'UP-01',
                            chosenPumpId,
                          )
                        }
                        className="min-h-[32px] px-2.5 py-1 text-xs font-semibold text-white bg-[#071936] hover:bg-[#0e2750] rounded-md inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                      >
                        <MapPin className="w-3 h-3" />
                        <span>Ack Arrival</span>
                      </button>
                      {trip.hasDriverContact && (
                        <>
                          {cachedContact !== undefined ? (
                            <span className="font-mono text-xs font-semibold text-[#071936]">
                              {cachedContact}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleRevealContact(trip.id)}
                              className="min-h-[32px] px-2 py-1 text-xs font-semibold text-[#0b74b0] hover:text-[#071936] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Phone className="w-3 h-3" />
                              <span>Call driver</span>
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}

              {issueLists.watch.map((trip) => {
                const remainMin = Math.max(
                  0,
                  Math.ceil((overdueMs - trip.transitMs) / 60_000),
                );
                return (
                  <div
                    key={`iss-w-${trip.id}`}
                    className="p-4 bg-amber-50/45 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#071936]">
                          {trip.tmNumber}
                        </span>
                        <span className="text-xs font-semibold text-amber-800">
                          SLA Watch · {remainMin}m remaining
                        </span>
                      </div>
                      <div className="text-xs text-slate-600 mt-0.5">
                        <span className="font-mono">{trip.plantId}</span> ·{' '}
                        {trip.quantityM3.toFixed(1)} m³ · Elapsed{' '}
                        <LiveElapsedTimer
                          sinceMs={trip.dispatchMs}
                          className="font-mono tabular-nums"
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery(trip.tmNumber);
                        setStatusFilter('IN_TRANSIT');
                      }}
                      className="min-h-[32px] px-2.5 py-1 text-xs font-semibold text-amber-900 bg-white border border-amber-300 rounded-md hover:bg-amber-100/70 shrink-0 cursor-pointer"
                    >
                      Focus
                    </button>
                  </div>
                );
              })}

              {issueLists.busyZones.map((zone) => (
                <div
                  key={`iss-zone-${zone.id}`}
                  className="p-4 bg-purple-50/50 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#75479c]">
                      High Unloading Load · {zone.id} ZONE ({zone.unloadingNow} mixers active)
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      Coordinate pump discharge across {zone.pumpRange}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setZoneFilter(zone.id);
                      setStatusFilter('ARRIVED');
                    }}
                    className="min-h-[32px] px-2.5 py-1 text-xs font-semibold text-[#75479c] bg-white border border-purple-200 rounded-md hover:bg-purple-100/60 shrink-0 cursor-pointer"
                  >
                    Filter Zone
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Live Continuous Concrete Activity Feed */}
        <section className="xl:col-span-7 bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
          <div className="px-5 py-4 border-b border-[#dce4f0] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Activity className="w-4 h-4 text-[#0b74b0] shrink-0" />
              <div>
                <h2 className="text-sm font-bold text-[#071936]">
                  Live Continuous Concrete Activity Stream
                </h2>
                <p className="text-xs text-slate-500">
                  Real-time chronological feed of plant dispatches, arrivals, and placed pours
                </p>
              </div>
            </div>
            <span className="font-mono text-xs text-slate-500 tabular-nums shrink-0">
              {liveActivityFeed.length} events
            </span>
          </div>

          {liveActivityFeed.length === 0 ? (
            <div className="p-10 text-center space-y-1.5">
              <div className="text-sm font-semibold text-[#071936]">
                Waiting for first pour activity
              </div>
              <p className="text-xs text-slate-500">
                Every plant dispatch, bay arrival, and completed concrete pour appears here live.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#eaf0f8] max-h-[380px] overflow-y-auto">
              <AnimatePresence initial={false}>
                {liveActivityFeed.map((ev) => {
                  const ageMin = Math.max(0, Math.floor((slaTickMs - ev.atMs) / 60_000));
                  const ageLabel =
                    ageMin === 0 ? 'Just now' : ageMin < 60 ? `${ageMin}m ago` : `${Math.floor(ageMin / 60)}h ago`;

                  return (
                    <motion.div
                      key={ev.key}
                      initial={{ opacity: 0, y: -6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.18 }}
                      className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#f7faff] transition-colors"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <span
                          className={`mt-0.5 w-7 h-7 rounded-md flex items-center justify-center shrink-0 ${
                            ev.kind === 'COMPLETED'
                              ? 'bg-emerald-50 text-emerald-700'
                              : ev.kind === 'ARRIVED'
                                ? 'bg-purple-50 text-[#75479c]'
                                : overdueTripIds.has(ev.trip.id)
                                  ? 'bg-rose-50 text-[#bd3861]'
                                  : 'bg-sky-50 text-[#0b74b0]'
                          }`}
                        >
                          {ev.kind === 'COMPLETED' ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : ev.kind === 'ARRIVED' ? (
                            <MapPin className="w-3.5 h-3.5" />
                          ) : (
                            <Truck className="w-3.5 h-3.5" />
                          )}
                        </span>

                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold text-[#071936] truncate">
                            {ev.headline}
                          </div>
                          <div className="text-xs text-slate-500 truncate mt-0.5">
                            {ev.detail}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-right">
                          <div className="font-mono text-[11px] font-semibold text-[#071936] tabular-nums">
                            {formatShortTime(new Date(ev.atMs))}
                          </div>
                          <div className="font-mono text-[10.5px] text-slate-400 tabular-nums">
                            {ageLabel}
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          )}
        </section>
      </div>

      {/* Live Transit & Receipt Ledger */}
      <section className="bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
        <div className="px-5 py-4 border-b border-[#dce4f0] flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3.5">
          {/* Functional Segmented Status Tabs */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#f3f6fb] rounded-md w-fit">
            {(
              [
                { id: 'ACTIVE', label: `Active (${metrics.inTransitCount + metrics.arrivedCount})` },
                { id: 'IN_TRANSIT', label: `In Transit (${metrics.inTransitCount})` },
                { id: 'OVERDUE', label: `Overdue (${metrics.overdueCount})` },
                { id: 'ARRIVED', label: `Unloading (${metrics.arrivedCount})` },
                { id: 'COMPLETED', label: `Completed (${metrics.completedCount})` },
                { id: 'ALL', label: `All (${trips.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-[5px] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-white text-[#071936] font-semibold shadow-2xs'
                    : 'text-slate-600 hover:text-[#071936]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Search & Station Filters */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search TM plate or Trip ID..."
                className="w-full sm:w-56 min-h-[38px] pl-8.5 pr-3 py-1.5 text-xs font-medium bg-[#f3f6fb] border border-[#dce4f0] rounded-md focus:outline-none focus:bg-white focus:border-[#0b74b0]"
              />
            </div>

            <select
              value={plantFilter}
              onChange={(e) => setPlantFilter(e.target.value)}
              aria-label="Filter by RMX Plant"
              className="min-h-[38px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-[#dce4f0] rounded-md focus:outline-none focus:border-[#0b74b0]"
            >
              <option value="ALL">All {RMX_PLANTS.length} RMX Plants</option>
              {RMX_PLANTS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id} · {p.name}
                </option>
              ))}
            </select>

            <select
              value={zoneFilter}
              onChange={(e) => setZoneFilter(e.target.value)}
              aria-label="Filter by Unloading Zone"
              className="min-h-[38px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-[#dce4f0] rounded-md focus:outline-none focus:border-[#75479c]"
            >
              <option value="ALL">All Zones (SOUTH · EAST · NORTH)</option>
              {UNLOADING_ZONES.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.id} Zone ({z.pumpRange})
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading ? (
          <div className="p-6 space-y-2.5">
            {[1, 2, 3, 4].map((row) => (
              <div key={row} className="h-12 bg-slate-100 rounded-md" />
            ))}
          </div>
        ) : filteredTrips.length === 0 ? (
          <div className="px-6 py-16 text-center space-y-3">
            <h3 className="text-base font-bold text-[#071936]">
              {trips.length === 0
                ? 'Ready for continuous concrete pour dispatch'
                : 'No trips match the active filters'}
            </h3>
            <p className="text-sm text-slate-500 max-w-md mx-auto">
              {trips.length === 0
                ? `Dispatch the first transit mixer from any of the ${RMX_PLANTS.length} RMX plants or load a sample shift to inspect live transit timers and corridor flow.`
                : 'Adjust the status tab, plant selector, zone filter, or TM registration search above.'}
            </p>
            {trips.length === 0 && (
              <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => onNavigateTab('dispatch')}
                  className="min-h-[42px] px-5 py-2 text-sm font-semibold text-white bg-adani-spectrum hover:brightness-110 rounded-md transition-all cursor-pointer"
                >
                  Dispatch First TM
                </button>
                <button
                  type="button"
                  onClick={handleSeedDemo}
                  disabled={seeding}
                  className="min-h-[42px] px-5 py-2 text-sm font-medium text-[#071936] bg-[#f3f6fb] border border-[#c6d4e8] hover:bg-[#e7effa] rounded-md transition-colors cursor-pointer"
                >
                  {seeding ? 'Loading Shift...' : 'Load Demo Shift'}
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#dce4f0] bg-[#f7f9fc] text-[11.5px] font-semibold text-slate-500">
                  <th className="py-3 px-5 whitespace-nowrap">TM Plate / Trip ID</th>
                  <th className="py-3 px-4 whitespace-nowrap">State</th>
                  <th className="py-3 px-4 whitespace-nowrap">Origin RMX Plant</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Volume (m³)</th>
                  <th className="py-3 px-4 whitespace-nowrap">Batch / Temp</th>
                  <th className="py-3 px-4 whitespace-nowrap">Dispatched</th>
                  <th className="py-3 px-4 whitespace-nowrap">Elapsed / SLA Runway</th>
                  <th className="py-3 px-4 whitespace-nowrap">Unloading Pump / Zone</th>
                  <th className="py-3 px-4 whitespace-nowrap">Driver / Mix Note</th>
                  <th className="py-3 px-5 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eaf0f8] text-[13.5px]">
                {visibleTrips.map((trip) => {
                  const cachedContact = contactCache[trip.id];
                  const dispatchDate = new Date(trip.dispatchMs);
                  const completedDate = trip.completedAt ? new Date(trip.completedAt) : null;

                  return (
                    <tr
                      key={trip.id}
                      className={`transition-colors duration-150 ${
                        trip.isOverdue
                          ? 'bg-rose-50/75 hover:bg-rose-50'
                          : trip.isWarning
                            ? 'bg-amber-50/45 hover:bg-amber-50/80'
                            : 'hover:bg-[#f7faff]'
                      }`}
                    >
                      <td className="py-3.5 px-5 whitespace-nowrap">
                        <div className="font-mono text-[13.5px] font-bold text-[#071936] tracking-tight">
                          {trip.tmNumber}
                        </div>
                        <div className="font-mono text-[11.5px] text-slate-500 tabular-nums">
                          {trip.tripCode}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {trip.isOverdue ? (
                          <div className="space-y-0.5">
                            <span className="text-xs font-bold text-[#bd3861] inline-flex items-center gap-1">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              OVERDUE
                            </span>
                            <div className="font-mono text-[11px] text-[#bd3861] tabular-nums">
                              +{trip.overdueByMin}m past limit
                            </div>
                          </div>
                        ) : trip.isWarning ? (
                          <div className="space-y-0.5">
                            <span className="text-xs font-semibold text-amber-800">
                              In Transit · Watch
                            </span>
                            <div className="text-[11px] text-amber-700">Approaching SLA</div>
                          </div>
                        ) : trip.status === 'IN_TRANSIT' ? (
                          <span className="text-xs font-semibold text-[#0b74b0]">In Transit</span>
                        ) : trip.status === 'ARRIVED' ? (
                          <div className="space-y-0.5">
                            <span className="text-xs font-semibold text-[#75479c]">
                              Waiting at Site
                            </span>
                            <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                              Bay time{' '}
                              {trip.arrivedMs ? (
                                <LiveElapsedTimer sinceMs={trip.arrivedMs} />
                              ) : (
                                formatDuration(trip.unloadingMs)
                              )}
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-0.5">
                            <span className="text-xs font-semibold text-emerald-700">
                              Completed
                            </span>
                            <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                              Closed {formatShortTime(completedDate)}
                            </div>
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-bold text-[#071936]">
                          {trip.plantId}
                        </div>
                        <div className="text-xs text-slate-500">{trip.plantName}</div>
                      </td>

                      <td className="py-3.5 px-4 text-right font-mono font-bold text-[#071936] tabular-nums whitespace-nowrap">
                        {trip.quantityM3.toFixed(1)}
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {trip.batchNumber || trip.temperatureC !== null ? (
                          <div>
                            <div className="font-mono text-xs font-bold text-[#071936]">
                              {trip.batchNumber || '—'}
                            </div>
                            <div className="font-mono text-[11px] font-semibold text-amber-800 tabular-nums">
                              {trip.temperatureC !== null ? `${trip.temperatureC.toFixed(1)} °C` : '—'}
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-medium text-[#071936] tabular-nums">
                          {formatShortTime(dispatchDate)}
                        </div>
                        <div className="text-[11.5px] text-slate-500 truncate max-w-[130px]">
                          {trip.dispatcherName}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="w-28 space-y-1.5">
                          <div
                            className={`font-mono text-[13.5px] font-bold tabular-nums leading-none ${
                              trip.isOverdue
                                ? 'text-[#bd3861]'
                                : trip.isWarning
                                  ? 'text-amber-700'
                                  : 'text-[#071936]'
                            }`}
                          >
                            {trip.status === 'IN_TRANSIT' ? (
                              <LiveElapsedTimer sinceMs={trip.dispatchMs} />
                            ) : (
                              formatDuration(trip.transitMs)
                            )}
                          </div>
                          <div className="w-full h-[3px] bg-slate-200/80 rounded-full overflow-hidden">
                            <div
                              className={`h-full transition-all duration-300 ${
                                trip.isOverdue
                                  ? 'bg-[#bd3861]'
                                  : trip.isWarning
                                    ? 'bg-amber-500'
                                    : trip.status === 'COMPLETED'
                                      ? 'bg-emerald-600'
                                      : 'bg-[#0b74b0]'
                              }`}
                              style={{ width: `${Math.max(4, trip.slaRatio)}%` }}
                            />
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {trip.pumpName ? (
                          <div>
                            <div className="font-mono text-xs font-bold text-[#75479c]">
                              {trip.pumpName} · {trip.zone}
                            </div>
                            <div className="text-xs text-slate-500">{trip.unloadingPointName}</div>
                          </div>
                        ) : trip.unloadingPointId ? (
                          <div>
                            <div className="font-mono text-xs font-bold text-[#071936]">
                              {trip.unloadingPointId}
                            </div>
                            <div className="text-xs text-slate-500">{trip.unloadingPointName}</div>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">En route</span>
                        )}
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="space-y-1 max-w-[210px]">
                          {trip.hasDriverContact && (
                            <div>
                              {cachedContact !== undefined ? (
                                <span className="font-mono text-xs font-medium text-[#071936] tabular-nums">
                                  {cachedContact}
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleRevealContact(trip.id)}
                                  disabled={loadingContactId === trip.id}
                                  className="text-xs font-semibold text-[#0b74b0] hover:text-[#071936] inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Phone className="w-3 h-3" />
                                  <span>
                                    {loadingContactId === trip.id ? 'Loading...' : 'Driver phone'}
                                  </span>
                                </button>
                              )}
                            </div>
                          )}
                          {trip.notes ? (
                            <div className="text-xs text-slate-500 truncate" title={trip.notes}>
                              {trip.notes}
                            </div>
                          ) : (
                            !trip.hasDriverContact && (
                              <span className="text-xs text-slate-400">—</span>
                            )
                          )}
                        </div>
                      </td>

                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {trip.status === 'IN_TRANSIT' && (
                            <>
                              <select
                                value={rowPumpChoice[trip.id] || UNLOADING_PUMPS[0]?.id || 'PUMP-01'}
                                onChange={(e) =>
                                  setRowPumpChoice((prev) => ({
                                    ...prev,
                                    [trip.id]: e.target.value,
                                  }))
                                }
                                aria-label={`Select unloading pump for ${trip.tmNumber}`}
                                className="min-h-[32px] px-1.5 py-1 text-[11px] font-mono font-semibold bg-white border border-[#c6d4e8] rounded-md text-[#071936]"
                              >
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
                                onClick={() => {
                                  const selectedPumpId =
                                    rowPumpChoice[trip.id] || UNLOADING_PUMPS[0]?.id || 'PUMP-01';
                                  void handleQuickArrive(
                                    trip,
                                    UNLOADING_POINTS[0]?.id || 'UP-01',
                                    selectedPumpId,
                                  );
                                }}
                                disabled={busyTripId === trip.id}
                                title="Acknowledge arrival at selected pump"
                                className="min-h-[32px] px-2.5 py-1 inline-flex items-center gap-1 text-xs font-semibold text-[#0b74b0] bg-[#0b74b0]/10 hover:bg-[#0b74b0]/18 rounded-md transition-colors disabled:opacity-45 cursor-pointer"
                              >
                                <MapPin className="w-3 h-3" />
                                <span>Ack Arrival</span>
                              </button>
                            </>
                          )}
                          {trip.status === 'ARRIVED' && (
                            <button
                              type="button"
                              onClick={() => void handleQuickComplete(trip)}
                              disabled={busyTripId === trip.id}
                              title="Mark unloading completed and release mixer"
                              className="min-h-[32px] px-2.5 py-1 inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-md transition-colors disabled:opacity-45 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Complete</span>
                            </button>
                          )}
                          {trip.status === 'COMPLETED' && (
                            <span className="font-mono text-[11px] text-slate-400">Closed</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filteredTrips.length > visibleTrips.length && (
              <div className="px-5 py-3.5 border-t border-[#eaf0f8] bg-[#f7f9fc] flex flex-wrap items-center justify-between gap-3 text-xs">
                <span className="text-slate-600 font-mono tabular-nums">
                  Showing {visibleTrips.length} of {filteredTrips.length} trips (Export CSV includes all{' '}
                  {filteredTrips.length})
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setVisibleTripLimit((prev) => prev + 100)}
                    className="min-h-[34px] px-3.5 py-1.5 font-semibold text-[#071936] bg-white border border-[#c6d4e8] hover:border-[#0b74b0] rounded-md cursor-pointer"
                  >
                    Show 100 More ({filteredTrips.length - visibleTrips.length} remaining)
                  </button>
                  {visibleTrips.length < Math.min(filteredTrips.length, 500) && (
                    <button
                      type="button"
                      onClick={() => setVisibleTripLimit(Math.min(filteredTrips.length, 500))}
                      className="min-h-[34px] px-3 py-1.5 font-semibold text-[#0b74b0] hover:text-[#071936] cursor-pointer"
                    >
                      Show {filteredTrips.length > 500 ? '500' : 'All'}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Network Throughput Matrix: 11 RMX Plants & Zone Summary */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-7 bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
          <div className="px-5 py-4 border-b border-[#dce4f0] flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-[#071936]">
                {RMX_PLANTS.length} RMX Supply Plants
              </h2>
              <p className="text-xs text-slate-500">Click any plant row to filter the live board</p>
            </div>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              RMX-01 – RMX-{String(RMX_PLANTS.length).padStart(2, '0')}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#eaf0f8] bg-[#f7f9fc] text-slate-500 font-semibold">
                  <th className="py-2.5 px-5">Plant</th>
                  <th className="py-2.5 px-3">Output Share</th>
                  <th className="py-2.5 px-3 text-right">In Transit</th>
                  <th className="py-2.5 px-3 text-right">Trips</th>
                  <th className="py-2.5 px-5 text-right">Volume (m³)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eaf0f8]">
                {plantStats.map((plant) => (
                  <tr
                    key={plant.id}
                    onClick={() => setPlantFilter(plantFilter === plant.id ? 'ALL' : plant.id)}
                    className={`cursor-pointer transition-colors ${
                      plantFilter === plant.id ? 'bg-[#0b74b0]/10' : 'hover:bg-[#f7faff]'
                    }`}
                  >
                    <td className="py-2.5 px-5 whitespace-nowrap">
                      <span className="font-mono font-bold text-[#071936]">{plant.id}</span>
                      <span className="text-slate-700 font-medium"> · {plant.name}</span>
                      {plant.vendorCode && (
                        <span className="ml-1.5 font-mono text-[11px] text-slate-400">
                          ({plant.vendorCode})
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 w-28">
                      <div className="w-full h-1.5 bg-[#eaf0f8] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-adani-spectrum rounded-full transition-all duration-300"
                          style={{
                            width: `${plant.totalM3 > 0 ? Math.max(8, plant.sharePct) : 0}%`,
                          }}
                        />
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#0b74b0]">
                      {plant.inTransit}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                      {plant.dispatchedTrips}
                    </td>
                    <td className="py-2.5 px-5 text-right font-mono tabular-nums font-bold text-[#071936]">
                      {plant.totalM3.toFixed(1)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="xl:col-span-5 bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
          <div className="px-5 py-4 border-b border-[#dce4f0] flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-[#071936]">
                {UNLOADING_POINTS[0]?.name || 'Unloading point'} · Zone Summary
              </h2>
              <p className="text-xs text-slate-500">
                Click any zone to filter the ledger ({UNLOADING_PUMPS.length} pumps total)
              </p>
            </div>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              SOUTH · EAST · NORTH
            </span>
          </div>
          <div className="divide-y divide-[#eaf0f8]">
            {zoneStats.map((z) => {
              const pct = Math.min(
                100,
                (z.receivedM3 / Math.max(1, metrics.completedM3 || config.targetVolumeM3)) * 100,
              );
              return (
                <div
                  key={z.id}
                  onClick={() => setZoneFilter(zoneFilter === z.id ? 'ALL' : z.id)}
                  className={`px-5 py-4 space-y-2.5 cursor-pointer transition-colors ${
                    zoneFilter === z.id ? 'bg-[#75479c]/10' : 'hover:bg-[#f7faff]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-[13.5px] font-semibold text-[#071936]">
                        <span className="font-mono font-bold">{z.id} ZONE</span> · {z.pumpRange}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {z.activePumpCount > 0
                          ? `${z.activePumpCount} active ${z.activePumpCount === 1 ? 'pump' : 'pumps'} · ${z.unloadingM3.toFixed(1)} m³ unloading`
                          : `${z.pumpCount} pumps ready`}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono text-[13px] font-bold text-[#071936] tabular-nums">
                        {z.receivedM3.toFixed(1)}{' '}
                        <span className="text-slate-400 font-normal">m³ placed</span>
                      </div>
                      <div className="text-xs mt-0.5">
                        {z.unloadingNow > 0 ? (
                          <span className="font-semibold text-[#75479c]">
                            {z.unloadingNow} pending unload
                          </span>
                        ) : (
                          <span className="text-slate-500">0 pending unload</span>
                        )}
                        <span className="text-slate-300"> · </span>
                        <span className="font-mono text-slate-500 tabular-nums">
                          {z.completedTrips} done
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="w-full h-1.5 bg-[#eaf0f8] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#75479c] rounded-full transition-all duration-300"
                      style={{ width: `${z.receivedM3 > 0 ? Math.max(6, pct) : 0}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Bottom Control Tower Utility: Password-Protected Deletion of In-Transit TM Trips */}
      <section className="bg-white border border-[#dce4f0] rounded-lg overflow-hidden shadow-2xs">
        <div className="px-5 py-4 border-b border-[#dce4f0] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-[#f9fbff]">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-md bg-rose-50 border border-rose-200 flex items-center justify-center shrink-0 text-[#bd3861]">
              <Trash2 className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-bold text-[#071936]">
                  Delete TM in Transit (Never Arrived)
                </h2>
                <span className="font-mono text-xs text-slate-500 tabular-nums">
                  {totalInTransitCount} in transit
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Password-protected removal for dispatched TMs that never reached an unloading point. Releases the mixer back to Available.
              </p>
            </div>
          </div>

          {totalInTransitCount > 0 && (
            <div className="relative w-full sm:w-64 shrink-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={deleteTransitSearch}
                onChange={(e) => setDeleteTransitSearch(e.target.value)}
                placeholder="Filter TM, trip ID, or plant..."
                aria-label="Filter in-transit TMs to delete"
                className="w-full min-h-[36px] pl-8 pr-3 py-1.5 text-xs bg-white border border-[#c6d4e8] rounded-md focus:outline-none focus:border-[#0b74b0]"
              />
            </div>
          )}
        </div>

        {deleteTransitNotice && (
          <div className="mx-5 mt-4 p-3 bg-emerald-50 border border-emerald-200 rounded-md flex items-center justify-between gap-3 text-xs text-emerald-800">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              <span className="font-medium">{deleteTransitNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setDeleteTransitNotice(null)}
              className="text-emerald-700 hover:text-emerald-950 p-1 cursor-pointer"
              aria-label="Dismiss notice"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {totalInTransitCount === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-slate-500">
            No TMs are currently in transit. Only active <span className="font-mono font-semibold text-slate-700">IN TRANSIT</span> dispatches can be removed here.
          </div>
        ) : inTransitTripsForRemoval.length === 0 ? (
          <div className="px-5 py-6 text-center text-xs text-slate-500">
            No in-transit TM matches &ldquo;{deleteTransitSearch.trim()}&rdquo;.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#eaf0f8] bg-[#f7faff] text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 px-5">TM &amp; Trip</th>
                  <th className="py-2.5 px-4">RMX Plant</th>
                  <th className="py-2.5 px-4">Load</th>
                  <th className="py-2.5 px-4">Dispatched / Elapsed</th>
                  <th className="py-2.5 px-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eaf0f8] text-xs">
                {inTransitTripsForRemoval.map((trip) => (
                  <tr
                    key={trip.id}
                    className={`transition-colors ${
                      trip.isOverdue
                        ? 'bg-rose-50/40 hover:bg-rose-50/70'
                        : 'hover:bg-[#f7faff]'
                    }`}
                  >
                    <td className="py-3 px-5">
                      <div className="font-mono font-bold text-[#071936] text-[13px]">
                        {trip.tmNumber}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                        {trip.tripCode}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-[#071936]">
                        {trip.plantId} · {trip.plantName}
                      </div>
                      {(trip.batchNumber || trip.temperatureC !== null) && (
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {[
                            trip.batchNumber ? trip.batchNumber : '',
                            trip.temperatureC !== null ? `${trip.temperatureC.toFixed(1)}°C` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono font-semibold text-[#071936] tabular-nums whitespace-nowrap">
                      {trip.quantityM3.toFixed(1)} m³
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-mono text-slate-700 tabular-nums">
                        {formatShortTime(new Date(trip.dispatchMs))}
                      </div>
                      <div
                        className={`font-mono text-[11px] font-semibold mt-0.5 tabular-nums ${
                          trip.isOverdue
                            ? 'text-[#bd3861]'
                            : trip.isWarning
                              ? 'text-amber-700'
                              : 'text-[#0b74b0]'
                        }`}
                      >
                        <LiveElapsedTimer sinceMs={trip.dispatchMs} /> in transit
                        {trip.isOverdue ? ' · Overdue' : ''}
                      </div>
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openDeleteTransitModal(trip)}
                        className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1.5 text-xs font-semibold text-[#bd3861] bg-white border border-rose-200 rounded-md hover:bg-rose-50 hover:border-rose-300 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete TM</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
        </>
      )}

      {/* SLA & Optional Shift PIN Modal */}
      <AnimatePresence>
        {showSlaModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 bg-[#071936]/65 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="bg-white border border-[#dce4f0] rounded-lg max-w-md w-full overflow-hidden shadow-xl"
            >
              <div className="h-[3px] w-full bg-adani-spectrum" aria-hidden="true" />
              <div className="p-6 space-y-5">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-bold text-[#071936]">
                    Pour Campaign &amp; Transit SLA
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowSlaModal(false)}
                    className="w-8 h-8 rounded-md text-slate-500 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                    aria-label="Close modal"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <form onSubmit={handleSaveSla} className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-slate-700">Campaign Title</label>
                    <input
                      type="text"
                      required
                      maxLength={100}
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 text-sm border border-[#c6d4e8] rounded-md focus:outline-none focus:border-[#0b74b0]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-slate-700">
                      Target Pour Volume (m³)
                    </label>
                    <input
                      type="number"
                      required
                      min={100}
                      max={500000}
                      value={draftTarget}
                      onChange={(e) => setDraftTarget(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 font-mono text-sm border border-[#c6d4e8] rounded-md focus:outline-none focus:border-[#0b74b0]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-slate-700">
                        Watch Alert (min)
                      </label>
                      <input
                        type="number"
                        required
                        min={5}
                        max={240}
                        value={draftWarn}
                        onChange={(e) => setDraftWarn(e.target.value)}
                        className="w-full min-h-[42px] px-3 py-2 font-mono text-sm border border-[#c6d4e8] rounded-md focus:outline-none focus:border-[#0b74b0]"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-slate-700">
                        Overdue Alert (min)
                      </label>
                      <input
                        type="number"
                        required
                        min={10}
                        max={360}
                        value={draftOverdue}
                        onChange={(e) => setDraftOverdue(e.target.value)}
                        className="w-full min-h-[42px] px-3 py-2 font-mono text-sm border border-[#c6d4e8] rounded-md focus:outline-none focus:border-[#0b74b0]"
                      />
                    </div>
                  </div>

                  {slaError && (
                    <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-md text-xs text-[#bd3861]">
                      {slaError}
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2.5 pt-2">
                    <button
                      type="button"
                      onClick={() => setShowSlaModal(false)}
                      className="min-h-[40px] px-4 py-2 text-sm font-medium text-slate-600 hover:text-[#071936] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingSla}
                      className="min-h-[40px] px-4 py-2 text-sm font-semibold text-white bg-[#071936] rounded-md hover:bg-[#0e2750] disabled:opacity-60 cursor-pointer"
                    >
                      {savingSla ? 'Saving...' : 'Save Settings'}
                    </button>
                  </div>
                </form>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Password-Protected Clear Shift Modal */}
      <AnimatePresence>
        {showClearModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 bg-[#071936]/70 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="bg-white border border-[#dce4f0] rounded-lg max-w-md w-full overflow-hidden shadow-xl"
            >
              <div className="h-[3px] w-full bg-[#bd3861]" aria-hidden="true" />
              <div className="p-6 space-y-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-md bg-rose-50 border border-rose-200 flex items-center justify-center shrink-0 text-[#bd3861]">
                      <Lock className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-[#071936]">
                        Clear Live Shift Data
                      </h3>
                      <p className="text-xs text-slate-500">
                        Password required to prevent accidental reset for all users
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={closeClearShiftModal}
                    disabled={resetting}
                    className="w-8 h-8 rounded-md text-slate-500 hover:bg-slate-100 flex items-center justify-center cursor-pointer disabled:opacity-50"
                    aria-label="Close modal"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="p-3 bg-rose-50/70 border border-rose-200 rounded-md text-xs text-slate-700 leading-relaxed">
                  This permanently erases all <strong className="font-mono text-[#071936]">{trips.length}</strong> recorded dispatch and unloading trips ({metrics.totalDispatchedM3.toFixed(1)} m³) from the shared live shift for every connected operator.
                </div>

                <form onSubmit={handleResetShift} className="space-y-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="clear-shift-password"
                      className="text-xs font-semibold text-slate-700"
                    >
                      Administrator Password
                    </label>
                    <div className="relative">
                      <input
                        id="clear-shift-password"
                        type={showClearPassword ? 'text' : 'password'}
                        required
                        autoFocus
                        autoComplete="current-password"
                        maxLength={128}
                        value={clearPassword}
                        onChange={(e) => {
                          setClearPassword(e.target.value);
                          if (clearError) setClearError(null);
                        }}
                        placeholder="Enter password to confirm clear"
                        className="w-full min-h-[42px] pl-3 pr-10 py-2 text-sm border border-[#c6d4e8] rounded-md focus:outline-none focus:border-[#bd3861]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowClearPassword((prev) => !prev)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-md text-slate-500 hover:text-[#071936] flex items-center justify-center cursor-pointer"
                        aria-label={showClearPassword ? 'Hide password' : 'Show password'}
                      >
                        {showClearPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {clearError && (
                    <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-md text-xs text-[#bd3861] font-medium">
                      {clearError}
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={closeClearShiftModal}
                      disabled={resetting}
                      className="min-h-[40px] px-4 py-2 text-sm font-medium text-slate-600 hover:text-[#071936] cursor-pointer disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={resetting || !clearPassword}
                      className="min-h-[40px] px-4 py-2 text-sm font-semibold text-white bg-[#bd3861] rounded-md hover:bg-[#a12d51] disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{resetting ? 'Verifying & Clearing...' : 'Verify & Clear Shift'}</span>
                    </button>
                  </div>
                </form>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Password-Protected Delete In-Transit TM Modal */}
      <AnimatePresence>
        {tripToDelete && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 bg-[#071936]/70 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="bg-white border border-[#dce4f0] rounded-lg max-w-md w-full overflow-hidden shadow-xl"
            >
              <div className="h-[3px] w-full bg-[#bd3861]" aria-hidden="true" />
              <div className="p-6 space-y-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-md bg-rose-50 border border-rose-200 flex items-center justify-center shrink-0 text-[#bd3861]">
                      <Lock className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-[#071936]">
                        Delete TM in Transit
                      </h3>
                      <p className="text-xs text-slate-500">
                        Password required to remove an unarrived trip
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={closeDeleteTransitModal}
                    disabled={deletingTransit}
                    className="w-8 h-8 rounded-md text-slate-500 hover:bg-slate-100 flex items-center justify-center cursor-pointer disabled:opacity-50"
                    aria-label="Close modal"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="p-3.5 bg-rose-50/70 border border-rose-200 rounded-md space-y-1.5 text-xs text-slate-700">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-[#071936] text-sm">
                      {tripToDelete.tmNumber}
                    </span>
                    <span className="font-mono text-slate-600">
                      {tripToDelete.tripCode}
                    </span>
                  </div>
                  <div>
                    <span className="font-semibold text-[#071936]">{tripToDelete.plantId}</span> · {tripToDelete.plantName} ·{' '}
                    <span className="font-mono font-semibold text-[#071936]">{tripToDelete.quantityM3.toFixed(1)} m³</span> · Dispatched{' '}
                    {parseIsoMs(tripToDelete.dispatchedAt) !== null
                      ? formatShortTime(new Date(tripToDelete.dispatchedAt))
                      : '—'}
                  </div>
                  <p className="text-[11px] text-slate-600 pt-0.5 leading-relaxed">
                    Removes this in-transit record from the live shift and releases <strong className="font-mono text-[#071936]">{tripToDelete.tmNumber}</strong> back to Available for dispatch.
                  </p>
                </div>

                <form onSubmit={handleConfirmDeleteInTransit} className="space-y-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="delete-transit-password"
                      className="text-xs font-semibold text-slate-700"
                    >
                      Authorization Password
                    </label>
                    <div className="relative">
                      <input
                        id="delete-transit-password"
                        type={showDeleteTransitPassword ? 'text' : 'password'}
                        required
                        autoFocus
                        autoComplete="current-password"
                        maxLength={128}
                        value={deleteTransitPassword}
                        onChange={(e) => {
                          setDeleteTransitPassword(e.target.value);
                          if (deleteTransitError) setDeleteTransitError(null);
                        }}
                        placeholder="Enter password to confirm delete"
                        className="w-full min-h-[42px] pl-3 pr-10 py-2 text-sm border border-[#c6d4e8] rounded-md focus:outline-none focus:border-[#bd3861]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowDeleteTransitPassword((prev) => !prev)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-md text-slate-500 hover:text-[#071936] flex items-center justify-center cursor-pointer"
                        aria-label={showDeleteTransitPassword ? 'Hide password' : 'Show password'}
                      >
                        {showDeleteTransitPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {deleteTransitError && (
                    <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-md text-xs text-[#bd3861] font-medium">
                      {deleteTransitError}
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={closeDeleteTransitModal}
                      disabled={deletingTransit}
                      className="min-h-[40px] px-4 py-2 text-sm font-medium text-slate-600 hover:text-[#071936] cursor-pointer disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={deletingTransit || !deleteTransitPassword.trim()}
                      className="min-h-[40px] px-4 py-2 text-sm font-semibold text-white bg-[#bd3861] rounded-md hover:bg-[#a12d51] disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{deletingTransit ? 'Verifying & Deleting...' : 'Verify & Delete TM'}</span>
                    </button>
                  </div>
                </form>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Full-Screen Control Tower Live Counter Wallboard */}
      <WallboardOverlay
        open={wallboardOpen}
        onClose={() => setWallboardOpen(false)}
        config={config}
        streamConnected={streamConnected}
        metrics={metrics}
        activeTrips={enrichedTrips
          .filter((t) => t.status !== 'COMPLETED')
          .sort((a, b) => {
            if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
            return b.dispatchMs - a.dispatchMs;
          })}
      />
    </div>
  );
}
