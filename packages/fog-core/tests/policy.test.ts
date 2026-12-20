import { describe, expect, it } from 'vitest';
import { evaluateAlertPolicy } from '../src/policy.js';
import { addMinutesIso } from '../src/time.js';
import type { AlertIntent, AlertState, BackupOption, RiskResult, TripRecord } from '../src/types.js';

function makeTrip(): TripRecord {
  return {
    tripId: 'trip-1',
    status: 'ACTIVE',
    version: 1,
    nextEvalAt: '2026-12-21T17:40:00+05:30',
    mode: 'replay',
    scenarioId: 'test',
    leg1: {
      trainNo: '90001',
      date: '2026-12-21',
      transferStation: 'CNB',
      schedArr: '2026-12-21T18:40:00+05:30',
    },
    leg2: {
      trainNo: '90002',
      schedDep: '2026-12-21T19:10:00+05:30',
      destination: 'PRYJ',
    },
    preset: 'standard',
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
    createdAt: '2026-12-21T17:40:00+05:30',
    updatedAt: '2026-12-21T17:40:00+05:30',
    expiresAt: 1800000000,
  };
}

function makeRisk(pMiss: number, dataAgeMin = 2): RiskResult {
  return {
    pMiss,
    pCatch: 1 - pMiss,
    muSlackMin: 0,
    scheduledSlackMin: 18,
    stalenessAdjustmentMin: 0.2 * dataAgeMin,
    sigmaMin: 6.5,
    sigmaDataMin: 5,
    components: { sigma0Min: 3, horizonMin: 3, dataAgeMin: 1, transferMin: 3.5, leg2Min: 1 },
    confidence: dataAgeMin > 10 ? 'LOW' : 'MEDIUM',
    uncertain: dataAgeMin > 10,
    dataAgeMin,
    minutesToArrival: 40,
    transferMin: 12,
    leg2DelayMin: 0,
  };
}

const nearBackup: BackupOption = {
  trainNo: '90004',
  dep: '19:55',
  schedDep: '2026-12-21T19:55:00+05:30',
  platform: '3',
  pCatch: 0.97,
  waitMin: 45,
};

const farBackup: BackupOption = {
  trainNo: '90007',
  dep: '20:40',
  schedDep: '2026-12-21T20:40:00+05:30',
  platform: '5',
  pCatch: 0.99,
  waitMin: 90,
};

function runSequence(
  steps: Array<{ pMiss: number; minOffset: number; dataAgeMin?: number; obsAt?: string; backup?: BackupOption | null }>
): { alerts: AlertIntent[]; states: AlertState[] } {
  const trip = makeTrip();
  const baseTime = '2026-12-21T17:40:00+05:30';
  const alerts: AlertIntent[] = [];
  const states: AlertState[] = [];
  let seq = 0;

  for (const step of steps) {
    const nowIso = addMinutesIso(baseTime, step.minOffset);
    const res = evaluateAlertPolicy({
      trip,
      risk: makeRisk(step.pMiss, step.dataAgeMin ?? 2),
      backup: step.backup === undefined ? nearBackup : step.backup,
      nowIso,
      latestObsAt: step.obsAt ?? '2026-12-21T17:40:00+05:30',
      delayMin: 20,
      transferStationName: 'Kanpur Central',
      alertIdFactory: () => `alert-${++seq}`,
    });

    trip.alertState = res.confirmedState;
    trip.pendingState = res.pendingState;
    trip.pendingCount = res.pendingCount;
    trip.uncertainAlertedForObsAt = res.markUncertainForObsAt;
    if (res.intent) {
      alerts.push(res.intent);
      trip.hasAlerted = true;
      trip.lastAlertAt = nowIso;
      trip.lastAlertRisk = step.pMiss;
      trip.lastAlertBackupKey =
        res.intent.backup ? `${res.intent.backup.trainNo}#${res.intent.backup.schedDep.slice(0, 16)}` : 'NONE';
    }
    states.push(trip.alertState);
  }

  return { alerts, states };
}

describe('alert policy', () => {
  it('oscillating between 0.45 and 0.55 sends at most one alert', () => {
    const { alerts } = runSequence([
      { pMiss: 0.45, minOffset: 0 },
      { pMiss: 0.55, minOffset: 2 },
      { pMiss: 0.45, minOffset: 4 },
      { pMiss: 0.55, minOffset: 6 },
      { pMiss: 0.45, minOffset: 8 },
      { pMiss: 0.55, minOffset: 10 },
      { pMiss: 0.55, minOffset: 12 },
      { pMiss: 0.45, minOffset: 14 },
      { pMiss: 0.55, minOffset: 16 },
    ]);
    expect(alerts.length).toBeLessThanOrEqual(1);
    expect(alerts.map((a) => a.type)).toEqual(['AT_RISK']);
  });

  it('a single spike above 0.5 sandwiched between low readings sends zero alerts', () => {
    const { alerts } = runSequence([
      { pMiss: 0.1, minOffset: 0 },
      { pMiss: 0.65, minOffset: 2 },
      { pMiss: 0.12, minOffset: 4 },
      { pMiss: 0.08, minOffset: 6 },
    ]);
    expect(alerts).toHaveLength(0);
  });

  it('a sustained rise sends one AT_RISK, then one LIKELY_MISSED, and nothing else', () => {
    const { alerts } = runSequence([
      { pMiss: 0.1, minOffset: 0 },
      { pMiss: 0.3, minOffset: 2 },
      { pMiss: 0.35, minOffset: 4 },
      { pMiss: 0.55, minOffset: 6 },
      { pMiss: 0.62, minOffset: 8 },
      { pMiss: 0.68, minOffset: 10 },
      { pMiss: 0.92, minOffset: 12 },
      { pMiss: 0.94, minOffset: 14 },
      { pMiss: 0.96, minOffset: 16 },
    ]);
    expect(alerts.map((a) => a.type)).toEqual(['AT_RISK', 'LIKELY_MISSED']);
  });

  it('sends RECOVERED only if an alert went out earlier', () => {
    const watchOnly = runSequence([
      { pMiss: 0.3, minOffset: 0 },
      { pMiss: 0.32, minOffset: 2 },
      { pMiss: 0.05, minOffset: 10 },
    ]);
    expect(watchOnly.alerts).toHaveLength(0);

    const afterAlert = runSequence([
      { pMiss: 0.6, minOffset: 0 },
      { pMiss: 0.62, minOffset: 2 },
      { pMiss: 0.08, minOffset: 10 },
      { pMiss: 0.05, minOffset: 12 },
    ]);
    expect(afterAlert.alerts.map((a) => a.type)).toEqual(['AT_RISK', 'RECOVERED']);
  });

  it('enforces cooldown except for escalation to LIKELY_MISSED', () => {
    const { alerts } = runSequence([
      { pMiss: 0.55, minOffset: 0 },
      { pMiss: 0.58, minOffset: 1 }, // AT_RISK fires at t=1
      { pMiss: 0.85, minOffset: 2 }, // +0.27 rise, suppressed by 5-min cooldown
      { pMiss: 0.93, minOffset: 3 }, // awaiting second reading
      { pMiss: 0.94, minOffset: 4 }, // LIKELY_MISSED bypasses cooldown!
    ]);
    expect(alerts.map((a) => a.type)).toEqual(['AT_RISK', 'LIKELY_MISSED']);
  });

  it('lowers AT_RISK threshold to 0.35 when backup wait > 45 min or no backup exists', () => {
    const withFarBackup = runSequence([
      { pMiss: 0.38, minOffset: 0, backup: farBackup },
      { pMiss: 0.39, minOffset: 2, backup: farBackup },
    ]);
    expect(withFarBackup.alerts.map((a) => a.type)).toEqual(['AT_RISK']);

    const withNoBackup = runSequence([
      { pMiss: 0.38, minOffset: 0, backup: null },
      { pMiss: 0.39, minOffset: 2, backup: null },
    ]);
    expect(withNoBackup.alerts.map((a) => a.type)).toEqual(['AT_RISK']);
    expect(withNoBackup.alerts[0]?.message).toContain('no later train');
  });

  it('reports UNCERTAIN once per silence episode and repeats only after a fresh observation', () => {
    const { alerts } = runSequence([
      { pMiss: 0.32, minOffset: 0, dataAgeMin: 12, obsAt: '2026-12-21T17:28:00+05:30' },
      { pMiss: 0.35, minOffset: 2, dataAgeMin: 14, obsAt: '2026-12-21T17:28:00+05:30' },
      { pMiss: 0.38, minOffset: 10, dataAgeMin: 22, obsAt: '2026-12-21T17:28:00+05:30' },
      // Fresh report arrives then goes silent again
      { pMiss: 0.32, minOffset: 20, dataAgeMin: 12, obsAt: '2026-12-21T17:48:00+05:30' },
    ]);
    expect(alerts.map((a) => a.type)).toEqual(['UNCERTAIN', 'UNCERTAIN']);
  });
});
