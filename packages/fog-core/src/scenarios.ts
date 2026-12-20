import { buildReplayTrainKey, epochMsToIstIso, parseIsoToEpochMs } from './time.js';
import type { ObservationRecord, ScenarioDefinition, ScenarioReport } from './types.js';

export interface FeedAdapter {
  getObservation(nowIso: string): ObservationRecord | null;
}

/**
 * ReplayAdapter reads recorded scenario reports against a virtual clock.
 * Silence is represented simply by having no new report after a given timestamp.
 */
export class ReplayAdapter implements FeedAdapter {
  private readonly sortedReports: ScenarioReport[];
  private readonly trainKey: string;
  private readonly ttlSeconds: number;

  constructor(
    public readonly scenario: ScenarioDefinition,
    tripId: string,
    trainNo: string,
    ttlSeconds = 7 * 24 * 3600
  ) {
    this.sortedReports = [...scenario.reports].sort(
      (a, b) => parseIsoToEpochMs(a.t) - parseIsoToEpochMs(b.t)
    );
    this.trainKey = buildReplayTrainKey(tripId, trainNo);
    this.ttlSeconds = ttlSeconds;
  }

  /**
   * Returns the latest observation with timestamp <= nowIso, or null if none yet.
   */
  getObservation(nowIso: string): ObservationRecord | null {
    const nowMs = parseIsoToEpochMs(nowIso);
    let latest: ScenarioReport | null = null;
    for (const report of this.sortedReports) {
      if (parseIsoToEpochMs(report.t) <= nowMs) {
        latest = report;
      } else {
        break;
      }
    }
    if (!latest) return null;
    return {
      trainKey: this.trainKey,
      observedAt: latest.t,
      delayMin: latest.delayMin,
      lastStation: latest.lastStation,
      source: 'replay',
      ttl: Math.floor(nowMs / 1000) + this.ttlSeconds,
    };
  }

  /**
   * Returns all reports emitted strictly after `afterIso` and at or before `upToIso`.
   */
  getNewReportsBetween(afterIso: string | null, upToIso: string): ObservationRecord[] {
    const afterMs = afterIso ? parseIsoToEpochMs(afterIso) : -Infinity;
    const upToMs = parseIsoToEpochMs(upToIso);
    return this.sortedReports
      .filter((r) => {
        const ms = parseIsoToEpochMs(r.t);
        return ms > afterMs && ms <= upToMs;
      })
      .map((r) => ({
        trainKey: this.trainKey,
        observedAt: r.t,
        delayMin: r.delayMin,
        lastStation: r.lastStation,
        source: 'replay' as const,
        ttl: Math.floor(upToMs / 1000) + this.ttlSeconds,
      }));
  }

  /**
   * Compute virtual clock time: virtualStart + (workerNow - replayStartedAt) * speed.
   * Clamped to [virtualStart, virtualEnd].
   */
  getVirtualNow(workerNowIso: string, replayStartedAtIso: string, speed: number): string {
    const virtualStartMs = parseIsoToEpochMs(this.scenario.virtualStart);
    const virtualEndMs = parseIsoToEpochMs(this.scenario.virtualEnd);
    const elapsedRealMs = Math.max(
      0,
      parseIsoToEpochMs(workerNowIso) - parseIsoToEpochMs(replayStartedAtIso)
    );
    const virtualMs = Math.min(virtualEndMs, virtualStartMs + elapsedRealMs * speed);
    return epochMsToIstIso(virtualMs);
  }
}

/**
 * Generates deterministic evaluation tick timestamps from virtualStart to virtualEnd.
 */
export function buildReplayTicks(scenario: ScenarioDefinition): string[] {
  const startMs = parseIsoToEpochMs(scenario.virtualStart);
  const endMs = parseIsoToEpochMs(scenario.virtualEnd);
  const stepMs = Math.max(1, scenario.evalStepMin) * 60 * 1000;
  const ticks: string[] = [];
  for (let ms = startMs; ms <= endMs; ms += stepMs) {
    ticks.push(epochMsToIstIso(ms));
  }
  if (ticks[ticks.length - 1] !== epochMsToIstIso(endMs)) {
    ticks.push(epochMsToIstIso(endMs));
  }
  return ticks;
}
