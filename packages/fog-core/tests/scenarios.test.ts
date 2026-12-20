import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateTrip } from '../src/evaluate.js';
import { ReplayAdapter, buildReplayTicks } from '../src/scenarios.js';
import type {
  AlertIntent,
  CorridorData,
  ScenarioDefinition,
  TimetableItem,
  TripRecord,
} from '../src/types.js';

const rootDir = resolve(import.meta.dirname, '../../..');
const corridor = JSON.parse(readFileSync(resolve(rootDir, 'data/corridor.json'), 'utf8')) as CorridorData;
const timetable = JSON.parse(readFileSync(resolve(rootDir, 'data/timetable.json'), 'utf8')) as TimetableItem[];

function loadScenario(id: string): ScenarioDefinition {
  return JSON.parse(
    readFileSync(resolve(rootDir, `data/scenarios/${id}.json`), 'utf8')
  ) as ScenarioDefinition;
}

function runGoldenScenario(scenarioId: string, preset: 'solo' | 'standard' | 'family' = 'standard') {
  const scenario = loadScenario(scenarioId);
  const adapter = new ReplayAdapter(scenario, 'golden-trip', '12302');
  const ticks = buildReplayTicks(scenario);

  let trip: TripRecord = {
    tripId: 'golden-trip',
    status: 'ACTIVE',
    version: 1,
    nextEvalAt: scenario.virtualStart,
    mode: 'replay',
    scenarioId,
    replayStartedAt: '2026-12-21T10:00:00+05:30',
    replaySpeed: 60,
    leg1: {
      trainNo: '12302',
      date: '2026-12-21',
      transferStation: 'CNB',
      schedArr: '2026-12-21T21:30:00+05:30',
    },
    leg2: {
      trainNo: '12310',
      schedDep: '2026-12-21T21:55:00+05:30',
      destination: 'PRYJ',
    },
    preset,
    alertState: 'OK',
    pendingState: null,
    pendingCount: 0,
    alertSeq: 0,
    hasAlerted: false,
    lastAlertAt: null,
    lastAlertRisk: null,
    lastAlertBackupKey: null,
    uncertainAlertedForObsAt: null,
    lastEval: null,
    evalHistory: [],
    createdAt: scenario.virtualStart,
    updatedAt: scenario.virtualStart,
    expiresAt: 1800000000,
  };

  const alerts: AlertIntent[] = [];
  for (const nowIso of ticks) {
    const obs = adapter.getObservation(nowIso);
    const out = evaluateTrip({
      trip,
      nowIso,
      observation: obs,
      candidates: timetable,
      segments: corridor.segments,
      transferStationName: 'Kanpur Central',
    });
    trip = out.updatedTrip;
    if (out.evaluation.alert) {
      alerts.push(out.evaluation.alert);
    }
  }

  return { trip, alerts };
}

describe('golden scenarios (real NDLS–CNB–PRYJ reference schedule)', () => {
  it('on_time sends zero alerts', () => {
    const { alerts } = runGoldenScenario('on_time');
    expect(alerts).toHaveLength(0);
  });

  it('slipping_then_recovers sends zero alerts (WATCH only)', () => {
    const { alerts, trip } = runGoldenScenario('slipping_then_recovers');
    expect(alerts).toHaveLength(0);
    expect(trip.evalHistory.some((h) => h.state === 'WATCH')).toBe(true);
    expect(trip.evalHistory.every((h) => h.state === 'OK' || h.state === 'WATCH')).toBe(true);
  });

  it('slips_past_threshold sends one AT_RISK then one LIKELY_MISSED, each with real backup 14006 (00:20)', () => {
    const { alerts } = runGoldenScenario('slips_past_threshold');
    expect(alerts.map((a) => a.type)).toEqual(['AT_RISK', 'LIKELY_MISSED']);
    for (const alert of alerts) {
      expect(alert.backup).not.toBeNull();
      expect(alert.backup?.trainNo).toBe('14006');
      expect(alert.message).toContain('00:20');
    }
  });

  it('feed_goes_silent sends one UNCERTAIN alert and at most one AT_RISK escalation after it', () => {
    const { alerts } = runGoldenScenario('feed_goes_silent');
    expect(alerts[0]?.type).toBe('UNCERTAIN');
    expect(alerts[0]?.message).toContain('No update from train 12302');
    expect(alerts.length).toBeLessThanOrEqual(2);
    if (alerts.length === 2) {
      expect(alerts[1]?.type).toBe('AT_RISK');
    }
  });

  it('switching preset from standard to family jumps P(miss) immediately', () => {
    const std = runGoldenScenario('slipping_then_recovers', 'standard');
    const fam = runGoldenScenario('slipping_then_recovers', 'family');
    const maxStd = Math.max(...std.trip.evalHistory.map((h) => h.pMiss));
    const maxFam = Math.max(...fam.trip.evalHistory.map((h) => h.pMiss));
    expect(maxFam).toBeGreaterThan(maxStd + 0.2);
    expect(fam.alerts.length).toBeGreaterThan(0);
  });
});
