import type {
  AlertItem,
  CorridorData,
  HealthResponse,
  PresetId,
  ScenarioSummary,
  TimelineResponse,
  TripResponse,
} from './types';

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '') || '/api';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let data: { error?: { message?: string } } = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      if (!res.ok) {
        throw new Error(`Request failed (${res.status}): ${text.slice(0, 120)}`);
      }
      throw new Error(`Unexpected non-JSON response from API (${res.status})`);
    }
  }
  if (!res.ok) {
    const message = data?.error?.message || `Request failed (${res.status})`;
    throw new Error(message);
  }
  return data as T;
}

export async function fetchHealth(): Promise<HealthResponse> {
  return request<HealthResponse>('/health');
}

export async function fetchCorridor(): Promise<CorridorData> {
  return request<CorridorData>('/corridor');
}

export async function fetchScenarios(): Promise<ScenarioSummary[]> {
  const res = await request<{ scenarios: ScenarioSummary[] }>('/scenarios');
  return res.scenarios;
}

export interface CreateTripPayload {
  leg1: { trainNo: string; date: string; transferStation: string; schedArr: string };
  leg2: { trainNo: string; schedDep: string; destination: string };
  preset: PresetId;
  contact?: { email?: string };
  mode: 'replay' | 'live';
  scenarioId?: string;
  speed?: number;
}

export async function createTrip(payload: CreateTripPayload): Promise<{ tripId: string }> {
  return request<{ tripId: string }>('/trips', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchTrip(tripId: string): Promise<TripResponse> {
  return request<TripResponse>(`/trips/${encodeURIComponent(tripId)}`);
}

export async function fetchAlerts(tripId: string): Promise<AlertItem[]> {
  const res = await request<{ alerts: AlertItem[] }>(`/trips/${encodeURIComponent(tripId)}/alerts`);
  return res.alerts;
}

export async function fetchTimeline(tripId: string): Promise<TimelineResponse> {
  return request<TimelineResponse>(`/trips/${encodeURIComponent(tripId)}/timeline`);
}

export async function updateTripPreset(tripId: string, preset: PresetId): Promise<TripResponse> {
  return request<TripResponse>(`/trips/${encodeURIComponent(tripId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ preset }),
  });
}

export async function restartReplay(tripId: string, speed: number): Promise<void> {
  await request(`/trips/${encodeURIComponent(tripId)}/replay/restart`, {
    method: 'POST',
    body: JSON.stringify({ speed }),
  });
}
