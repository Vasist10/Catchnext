import { buildLiveTrainKey, epochMsToIstIso } from './time.js';
import type { FeedAdapter } from './scenarios.js';
import type { ObservationRecord } from './types.js';

export interface LiveFeedReading {
  delayMin: number;
  lastStation?: string;
  observedAtIso?: string;
}

export type LiveFeedFetcher = (
  trainNo: string,
  date: string
) => Promise<LiveFeedReading | null>;

/**
 * Pluggable live train-status adapter behind the exact same FeedAdapter
 * contract as ReplayAdapter.
 *
 * Designed so Fog Mode never treats upstream failures or rate-limits as
 * "on time": if the fetcher fails or returns null, callers keep the last
 * known persisted observation so staleness naturally widens uncertainty
 * and eventually fires an UNCERTAIN alert.
 */
export class LiveAdapter implements FeedAdapter {
  private lastKnown: ObservationRecord | null;

  constructor(
    private readonly trainNo: string,
    private readonly date: string,
    private readonly fetcher: LiveFeedFetcher,
    initialLastKnown: ObservationRecord | null = null,
    private readonly ttlSeconds = 7 * 24 * 3600
  ) {
    this.lastKnown = initialLastKnown;
  }

  getObservation(_nowIso: string): ObservationRecord | null {
    return this.lastKnown;
  }

  /**
   * Poll the upstream rail status API. Never throws on transient upstream
   * errors — returns the last known observation (or null) and exposes status.
   */
  async refresh(nowIso: string = epochMsToIstIso(Date.now())): Promise<{
    observation: ObservationRecord | null;
    fetchedFresh: boolean;
    error: string | null;
  }> {
    try {
      const reading = await this.fetcher(this.trainNo, this.date);
      if (!reading || !Number.isFinite(reading.delayMin)) {
        return {
          observation: this.lastKnown,
          fetchedFresh: false,
          error: reading ? 'invalid_delay_reading' : 'no_reading_available',
        };
      }
      const obs: ObservationRecord = {
        trainKey: buildLiveTrainKey(this.trainNo, this.date),
        observedAt: reading.observedAtIso ?? nowIso,
        delayMin: Math.max(0, reading.delayMin),
        lastStation: reading.lastStation,
        source: 'live',
        ttl: Math.floor(Date.parse(nowIso) / 1000) + this.ttlSeconds,
      };
      this.lastKnown = obs;
      return { observation: obs, fetchedFresh: true, error: null };
    } catch (err) {
      return {
        observation: this.lastKnown,
        fetchedFresh: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

/**
 * Helper to create a LiveFeedFetcher against any JSON HTTP endpoint that accepts
 * `?trainNo=<n>&date=<YYYY-MM-DD>` (or URL template with `{trainNo}` / `{date}`).
 * Expects JSON containing `delayMin` (or `delay_minutes` / `delay`) and optional
 * `lastStation` / `currentStation`.
 */
export function createHttpLiveFeedFetcher(config: {
  endpointUrl: string;
  apiKey?: string;
  apiKeyHeader?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): LiveFeedFetcher {
  const fetchFn = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? 5000;
  const headerName = config.apiKeyHeader ?? 'x-api-key';

  return async (trainNo: string, date: string): Promise<LiveFeedReading | null> => {
    const url = config.endpointUrl.includes('{trainNo}')
      ? config.endpointUrl
          .replace('{trainNo}', encodeURIComponent(trainNo))
          .replace('{date}', encodeURIComponent(date))
      : `${config.endpointUrl}${config.endpointUrl.includes('?') ? '&' : '?'}trainNo=${encodeURIComponent(trainNo)}&date=${encodeURIComponent(date)}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const headers: Record<string, string> = { accept: 'application/json' };
      if (config.apiKey) {
        headers[headerName] = config.apiKey;
      }
      const res = await fetchFn(url, { headers, signal: controller.signal });
      if (!res.ok) {
        throw new Error(`Upstream HTTP ${res.status}`);
      }
      const payload = (await res.json()) as Record<string, unknown>;
      const rawDelay =
        payload.delayMin ?? payload.delay_minutes ?? payload.delay ?? payload.lateMin;
      const delayMin = Number(rawDelay);
      if (!Number.isFinite(delayMin)) {
        return null;
      }
      const station = payload.lastStation ?? payload.currentStation ?? payload.stationCode;
      const observedAt = payload.observedAt ?? payload.updatedAt;
      return {
        delayMin,
        lastStation: typeof station === 'string' ? station : undefined,
        observedAtIso: typeof observedAt === 'string' ? observedAt : undefined,
      };
    } finally {
      clearTimeout(timer);
    }
  };
}
