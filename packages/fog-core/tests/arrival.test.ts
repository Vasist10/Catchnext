import { describe, expect, it } from 'vitest';
import { computeRemainingScheduledMinutes, predictArrival } from '../src/arrival.js';
import type { CorridorSegment, ObservationRecord } from '../src/types.js';

const segments: CorridorSegment[] = [
  { from: 'NDLS', to: 'ALJN', scheduledMin: 110 },
  { from: 'ALJN', to: 'ETW', scheduledMin: 125 },
  { from: 'ETW', to: 'CNB', scheduledMin: 95 },
];

describe('arrival estimator', () => {
  it('computes remaining scheduled minutes across corridor segments', () => {
    expect(computeRemainingScheduledMinutes('ETW', 'CNB', segments)).toBe(95);
    expect(computeRemainingScheduledMinutes('NDLS', 'CNB', segments)).toBe(330);
    expect(computeRemainingScheduledMinutes('CNB', 'CNB', segments)).toBe(0);
    expect(computeRemainingScheduledMinutes('UNKNOWN', 'CNB', segments)).toBeNull();
    expect(computeRemainingScheduledMinutes('ETW', 'CNB', [])).toBeNull();
  });

  it('uses route_aware when lastStation and segments are available', () => {
    const obs: ObservationRecord = {
      trainKey: '90001#2026-12-21',
      observedAt: '2026-12-21T17:45:00+05:30',
      delayMin: 14,
      lastStation: 'ETW',
      source: 'replay',
      ttl: 9999999999,
    };
    const est = predictArrival({
      schedArrIso: '2026-12-21T18:40:00+05:30',
      transferStation: 'CNB',
      observation: obs,
      segments,
    });
    expect(est.method).toBe('route_aware');
    expect(est.remainingScheduledMin).toBe(95);
    expect(est.predictedDelayMin).toBe(14);
  });

  it('falls back to persistence when route data or lastStation is missing', () => {
    const obs: ObservationRecord = {
      trainKey: '90001#2026-12-21',
      observedAt: '2026-12-21T17:45:00+05:30',
      delayMin: 12,
      source: 'replay',
      ttl: 9999999999,
    };
    const est = predictArrival({
      schedArrIso: '2026-12-21T18:40:00+05:30',
      transferStation: 'CNB',
      observation: obs,
      segments,
    });
    expect(est.method).toBe('persistence_fallback');
    expect(est.predictedDelayMin).toBe(12);
    expect(est.note).toContain('persistence');
  });

  it('handles null observation gracefully', () => {
    const est = predictArrival({
      schedArrIso: '2026-12-21T18:40:00+05:30',
      transferStation: 'CNB',
      observation: null,
      segments,
    });
    expect(est.method).toBe('persistence_fallback');
    expect(est.predictedDelayMin).toBe(0);
  });
});
