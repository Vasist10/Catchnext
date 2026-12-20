import { ARRIVAL_CONFIG } from './config.js';
import { addMinutesIso } from './time.js';
import type { ArrivalEstimate, CorridorSegment, ObservationRecord } from './types.js';

export interface PredictArrivalInput {
  schedArrIso: string;
  transferStation: string;
  observation: ObservationRecord | null;
  segments?: CorridorSegment[];
  recoveryFractionPerHour?: number;
}

/**
 * Compute remaining scheduled runtime between lastStation and transferStation
 * by walking the ordered segment list. Returns null if either station is absent
 * or no forward path exists.
 */
export function computeRemainingScheduledMinutes(
  lastStation: string,
  transferStation: string,
  segments: CorridorSegment[]
): number | null {
  if (segments.length === 0) return null;
  if (lastStation === transferStation) return 0;

  let total = 0;
  let started = false;
  for (const seg of segments) {
    if (!started && seg.from === lastStation) {
      started = true;
    }
    if (started) {
      total += seg.scheduledMin;
      if (seg.to === transferStation) {
        return total;
      }
    }
  }
  return null;
}

/**
 * Route-aware arrival estimator (baseline).
 * Keeps arrival estimation strictly separate from uncertainty and connection risk.
 * If route-segment data or lastStation is unavailable, falls back to reported-delay
 * persistence and exposes that fallback in the explanation.
 */
export function predictArrival(input: PredictArrivalInput): ArrivalEstimate {
  const reportedDelayMin = input.observation ? Math.max(0, input.observation.delayMin) : 0;
  const lastStation = input.observation?.lastStation ?? null;
  const segments = input.segments ?? [];
  const recoveryRate = input.recoveryFractionPerHour ?? ARRIVAL_CONFIG.recoveryFractionPerHour;

  if (!input.observation) {
    return {
      predictedDelayMin: 0,
      predictedArrIso: input.schedArrIso,
      reportedDelayMin: 0,
      lastStation: null,
      remainingScheduledMin: null,
      method: 'persistence_fallback',
      note: 'No delay report received yet; falling back to 0 min persistence.',
    };
  }

  const remainingMin =
    lastStation !== null
      ? computeRemainingScheduledMinutes(lastStation, input.transferStation, segments)
      : null;

  if (remainingMin === null) {
    const predictedArrIso = addMinutesIso(input.schedArrIso, reportedDelayMin);
    return {
      predictedDelayMin: reportedDelayMin,
      predictedArrIso,
      reportedDelayMin,
      lastStation,
      remainingScheduledMin: null,
      method: 'persistence_fallback',
      note: lastStation
        ? `Route segments unavailable from ${lastStation} to ${input.transferStation}; using reported-delay persistence (${reportedDelayMin} min).`
        : `No lastStation in report; using reported-delay persistence (${reportedDelayMin} min).`,
    };
  }

  const recoveryMin = reportedDelayMin * recoveryRate * (remainingMin / 60);
  const predictedDelayMin = Math.max(0, reportedDelayMin - recoveryMin);
  const predictedArrIso = addMinutesIso(input.schedArrIso, predictedDelayMin);

  return {
    predictedDelayMin,
    predictedArrIso,
    reportedDelayMin,
    lastStation,
    remainingScheduledMin: remainingMin,
    method: 'route_aware',
    note:
      remainingMin === 0
        ? `Train already reported at ${input.transferStation} with ${reportedDelayMin} min delay.`
        : `Route-aware ETA from ${lastStation} (${remainingMin} min scheduled to ${input.transferStation}); estimated delay ${Math.round(predictedDelayMin * 10) / 10} min.`,
  };
}
