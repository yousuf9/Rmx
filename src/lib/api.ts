import type { LiveAppState, ProjectConfig, TripRecord } from '../types/domain';

let activeShiftPin = '';

export function setClientShiftPin(pin: string): void {
  activeShiftPin = pin.trim();
}

export function getClientShiftPin(): string {
  return activeShiftPin;
}

async function apiRequest<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (activeShiftPin) {
    headers.set('x-shift-pin', activeShiftPin);
  }

  const response = await fetch(url, {
    cache: 'no-store',
    ...options,
    headers,
  });
  const data = (await response.json().catch(() => ({}))) as { error?: string; code?: string };

  if (!response.ok) {
    const err = new Error(data.error || `Request failed (${response.status})`) as Error & {
      code?: string;
    };
    err.code = data.code;
    throw err;
  }

  return data as T;
}

export async function fetchInitialState(): Promise<LiveAppState> {
  return apiRequest<LiveAppState>('/api/state');
}

export function subscribeLiveState(
  onUpdate: (state: LiveAppState) => void,
  onStatusChange?: (connected: boolean) => void,
): () => void {
  const source = new EventSource('/api/events');

  source.addEventListener('state', (event) => {
    try {
      const parsed = JSON.parse((event as MessageEvent<string>).data) as LiveAppState;
      onUpdate(parsed);
      onStatusChange?.(true);
    } catch {
      // ignore malformed frame
    }
  });

  source.onopen = () => {
    onStatusChange?.(true);
  };

  source.onerror = () => {
    onStatusChange?.(false);
  };

  return () => {
    source.close();
  };
}

export async function verifyShiftPin(pin: string): Promise<boolean> {
  const res = await apiRequest<{ valid: boolean }>('/api/verify-pin', {
    method: 'POST',
    body: JSON.stringify({ pin }),
  });
  return res.valid;
}

export interface DispatchPayload {
  tmNumber: string;
  quantityM3: number;
  plantId: string;
  dispatcherName: string;
  driverMobile: string;
  notes: string;
}

export async function dispatchTransitMixer(
  payload: DispatchPayload,
): Promise<{ trip: TripRecord; state?: LiveAppState }> {
  return apiRequest<{ trip: TripRecord; state?: LiveAppState }>('/api/trips/dispatch', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function acknowledgeArrival(params: {
  tripId: string;
  pointId: string;
  receiverName: string;
}): Promise<{ trip: TripRecord; state?: LiveAppState }> {
  return apiRequest<{ trip: TripRecord; state?: LiveAppState }>(
    `/api/trips/${encodeURIComponent(params.tripId)}/arrive`,
    {
      method: 'POST',
      body: JSON.stringify({
        pointId: params.pointId,
        receiverName: params.receiverName,
      }),
    },
  );
}

export async function completeUnloading(
  tripId: string,
): Promise<{ trip: TripRecord; state?: LiveAppState }> {
  return apiRequest<{ trip: TripRecord; state?: LiveAppState }>(
    `/api/trips/${encodeURIComponent(tripId)}/complete`,
    {
      method: 'POST',
    },
  );
}

export async function deleteTrip(
  tripId: string,
): Promise<{ deletedTripId: string; state?: LiveAppState }> {
  return apiRequest<{ deletedTripId: string; state?: LiveAppState }>(
    `/api/trips/${encodeURIComponent(tripId)}`,
    {
      method: 'DELETE',
    },
  );
}

export async function fetchDriverContact(tripId: string): Promise<string | null> {
  const res = await apiRequest<{ driverMobile: string | null }>(
    `/api/trips/${encodeURIComponent(tripId)}/contact`,
  );
  return res.driverMobile;
}

export async function updateProjectConfig(params: {
  projectName: string;
  targetVolumeM3: number;
  warningMinutes: number;
  overdueMinutes: number;
  shiftPin?: string;
}): Promise<{ config: ProjectConfig; state?: LiveAppState }> {
  return apiRequest<{ config: ProjectConfig; state?: LiveAppState }>('/api/config', {
    method: 'PUT',
    body: JSON.stringify(params),
  });
}

export async function seedDemoShift(): Promise<LiveAppState> {
  return apiRequest<LiveAppState>('/api/demo-shift', { method: 'POST' });
}

export async function resetShiftData(): Promise<LiveAppState> {
  return apiRequest<LiveAppState>('/api/reset-shift', { method: 'POST' });
}
