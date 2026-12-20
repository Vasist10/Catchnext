import { describe, expect, it } from 'vitest';
import { evaluateAlertPolicy } from '../src/policy.js';
import { rankBackups } from '../src/ranker.js';
import { ReplayAdapter } from '../src/scenarios.js';
import {
  ConditionalCheckFailedError,
  InMemoryFogStore,
  createOutboxAlertRecord,
} from '../src/store.js';
import { buildAlertMessage } from '../src/templates.js';
import {
  addMinutesIso,
  buildAlertSortKey,
  buildBackupKey,
  buildLiveTrainKey,
  buildReplayTrainKey,
  buildStationDateKey,
  diffMinutes,
  epochMsToIstIso,
  formatTimeHHMM,
  isoToEpochMinutes,
  normalizeToIstIso,
  parseIsoToEpochMs,
} from '../src/time.js';
import type { RiskResult, ScenarioDefinition, TimetableItem, TripRecord } from '../src/types.js';
import { createTripRequestSchema, validateCreateTripDomain } from '../src/validation.js';

describe('time helpers', () => {
  it('parses, formats, normalizes and builds keys accurately', () => {
    const iso = '2026-12-21T18:40:00+05:30';
    expect(isoToEpochMinutes(iso)).toBe(parseIsoToEpochMs(iso) / 60000);
    expect(epochMsToIstIso(parseIsoToEpochMs(iso))).toBe(iso);
    expect(addMinutesIso(iso, 30)).toBe('2026-12-21T19:10:00+05:30');
    expect(diffMinutes('2026-12-21T19:10:00+05:30', iso)).toBe(30);
    expect(formatTimeHHMM(iso)).toBe('18:40');
    expect(normalizeToIstIso('2026-12-21', '18:40')).toBe(iso);
    expect(normalizeToIstIso('2026-12-21', '18:40:00')).toBe(iso);
    expect(normalizeToIstIso('2026-12-21', iso)).toBe(iso);
    expect(() => parseIsoToEpochMs('not-a-date')).toThrow('Invalid ISO timestamp');

    expect(buildLiveTrainKey('90001', '2026-12-21')).toBe('90001#2026-12-21');
    expect(buildReplayTrainKey('t1', '90001')).toBe('replay#t1#90001');
    expect(buildStationDateKey('cnb', '2026-12-21')).toBe('CNB#2026-12-21');
    expect(buildBackupKey('90004', '2026-12-21T19:55:00+05:30')).toBe('90004#2026-12-21T19:55');
    expect(buildAlertSortKey(iso, 3)).toBe(`${iso}#000003`);
  });
});

describe('validation', () => {
  const stations = new Set(['CNB', 'PRYJ']);
  const scenarios = new Set(['slips_past_threshold']);

  it('validates domain rules cleanly', () => {
    const valid = createTripRequestSchema.parse({
      leg1: { trainNo: '90001', date: '2026-12-21', transferStation: 'CNB', schedArr: '18:40' },
      leg2: { trainNo: '90002', schedDep: '19:10', destination: 'PRYJ' },
    });
    expect(validateCreateTripDomain(valid, stations, scenarios)).toBeNull();

    expect(
      validateCreateTripDomain(
        { ...valid, leg1: { ...valid.leg1, transferStation: 'ZZZ' } },
        stations,
        scenarios
      )?.code
    ).toBe('UNKNOWN_STATION');

    expect(
      validateCreateTripDomain(
        { ...valid, leg2: { ...valid.leg2, destination: 'ZZZ' } },
        stations,
        scenarios
      )?.code
    ).toBe('UNKNOWN_STATION');

    expect(
      validateCreateTripDomain(
        { ...valid, leg1: { ...valid.leg1, schedArr: 'badtime' } },
        stations,
        scenarios
      )?.code
    ).toBe('INVALID_TIME');

    expect(
      validateCreateTripDomain(
        { ...valid, leg1: { ...valid.leg1, schedArr: '19:20' } },
        stations,
        scenarios
      )?.code
    ).toBe('INVALID_WINDOW');

    expect(
      validateCreateTripDomain(
        { ...valid, leg1: { ...valid.leg1, schedArr: '19:08' } },
        stations,
        scenarios
      )?.code
    ).toBe('WINDOW_TOO_SHORT');

    expect(
      validateCreateTripDomain(
        { ...valid, leg1: { ...valid.leg1, schedArr: '10:00' } },
        stations,
        scenarios
      )?.code
    ).toBe('WINDOW_TOO_LONG');

    expect(
      validateCreateTripDomain(
        { ...valid, scenarioId: 'nonexistent' },
        stations,
        scenarios
      )?.code
    ).toBe('UNKNOWN_SCENARIO');

    expect(
      validateCreateTripDomain(
        { ...valid, mode: 'live', scenarioId: undefined },
        stations,
        scenarios
      )
    ).toBeNull();
  });
});

describe('ReplayAdapter extra methods', () => {
  const scenario: ScenarioDefinition = {
    id: 'test_sc',
    title: 'Test',
    description: 'Test',
    expectedAlerts: [],
    demonstrates: 'Test',
    virtualStart: '2026-12-21T17:40:00+05:30',
    virtualEnd: '2026-12-21T18:10:00+05:30',
    evalStepMin: 5,
    reports: [
      { t: '2026-12-21T17:40:00+05:30', delayMin: 5, lastStation: 'ETW' },
      { t: '2026-12-21T17:50:00+05:30', delayMin: 12, lastStation: 'ETW' },
    ],
  };

  it('returns reports between timestamps and computes clamped virtual clock', () => {
    const adapter = new ReplayAdapter(scenario, 'trip-x', '90001');
    const first = adapter.getNewReportsBetween(null, '2026-12-21T17:45:00+05:30');
    expect(first).toHaveLength(1);
    expect(first[0]?.delayMin).toBe(5);

    const second = adapter.getNewReportsBetween(
      '2026-12-21T17:45:00+05:30',
      '2026-12-21T17:55:00+05:30'
    );
    expect(second).toHaveLength(1);
    expect(second[0]?.delayMin).toBe(12);

    expect(
      adapter.getVirtualNow('2026-12-21T10:00:30+05:30', '2026-12-21T10:00:00+05:30', 60)
    ).toBe('2026-12-21T18:10:00+05:30');
    expect(
      adapter.getVirtualNow('2026-12-21T10:00:10+05:30', '2026-12-21T10:00:00+05:30', 60)
    ).toBe('2026-12-21T17:50:00+05:30');
  });
});

describe('InMemoryFogStore full coverage', () => {
  it('supports live due trips, observations, timetable, claims, leases, and duplicate alert guard', async () => {
    const store = new InMemoryFogStore();
    const trip: TripRecord = {
      tripId: 'store-trip-1',
      status: 'ACTIVE',
      version: 1,
      nextEvalAt: '2026-12-21T17:40:00+05:30',
      mode: 'live',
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

    await store.putTrip(trip);
    expect(await store.listDueTrips('2026-12-21T17:41:00+05:30')).toHaveLength(1);
    expect(await store.listDueTrips('2026-12-21T17:39:00+05:30')).toHaveLength(0);

    // Observations
    expect(await store.getLatestObservation('90001#2026-12-21')).toBeNull();
    await store.putObservation({
      trainKey: '90001#2026-12-21',
      observedAt: '2026-12-21T17:40:00+05:30',
      delayMin: 5,
      source: 'live',
      ttl: 1800000000,
    });
    await store.putObservation({
      trainKey: '90001#2026-12-21',
      observedAt: '2026-12-21T17:40:00+05:30',
      delayMin: 8,
      source: 'live',
      ttl: 1800000000,
    });
    await store.putObservation({
      trainKey: '90001#2026-12-21',
      observedAt: '2026-12-21T17:45:00+05:30',
      delayMin: 12,
      source: 'live',
      ttl: 1800000000,
    });
    expect((await store.getLatestObservation('90001#2026-12-21'))?.delayMin).toBe(12);
    expect(
      (await store.getLatestObservation('90001#2026-12-21', '2026-12-21T17:42:00+05:30'))?.delayMin
    ).toBe(8);
    expect(await store.listObservations('90001#2026-12-21')).toHaveLength(2);

    // Timetable upsert & query
    const item: TimetableItem = {
      stationDate: 'CNB#2026-12-21',
      schedDep: '2026-12-21T19:55:00+05:30',
      trainNo: '90004',
      platform: '3',
      stopsAfter: ['PRYJ'],
    };
    await store.putTimetableItems([item, { ...item, platform: '4' }]);
    const tt = await store.queryTimetable(
      'CNB#2026-12-21',
      '2026-12-21T19:00:00+05:30',
      '2026-12-21T20:00:00+05:30'
    );
    expect(tt).toHaveLength(1);
    expect(tt[0]?.platform).toBe('4');

    // Outbox alert + duplicate alertId rejection + claim + lease expiry + complete
    const alert = createOutboxAlertRecord({
      tripId: trip.tripId,
      seq: 1,
      alertId: 'dup-id',
      type: 'AT_RISK',
      state: 'AT_RISK',
      uncertain: false,
      pMiss: 0.67,
      message: 'msg',
      backup: null,
      createdAtIso: '2026-12-21T17:45:00+05:30',
    });
    await store.commitTripEvaluation(1, { ...trip, alertSeq: 1 }, alert);
    await expect(
      store.commitTripEvaluation(2, { ...trip, alertSeq: 2 }, alert)
    ).rejects.toThrow(ConditionalCheckFailedError);

    expect(await store.listPendingAlerts('2026-12-21T17:46:00+05:30')).toHaveLength(1);
    const claimed = await store.claimAlertForSending(
      trip.tripId,
      alert.sortKey,
      '2026-12-21T17:46:00+05:30',
      '2026-12-21T17:48:00+05:30'
    );
    expect(claimed?.deliveryStatus).toBe('SENDING');
    // Cannot re-claim while lease active
    expect(
      await store.claimAlertForSending(
        trip.tripId,
        alert.sortKey,
        '2026-12-21T17:47:00+05:30',
        '2026-12-21T17:49:00+05:30'
      )
    ).toBeNull();
    // Can re-claim after lease expired
    expect(
      (await store.claimAlertForSending(
        trip.tripId,
        alert.sortKey,
        '2026-12-21T17:49:00+05:30',
        '2026-12-21T17:51:00+05:30'
      ))?.attemptCount
    ).toBe(2);
    // Missing alert claim returns null
    expect(
      await store.claimAlertForSending(
        trip.tripId,
        'missing',
        '2026-12-21T17:49:00+05:30',
        '2026-12-21T17:51:00+05:30'
      )
    ).toBeNull();

    await store.completeAlertDelivery(trip.tripId, alert.sortKey, 'SENT', {
      nextAttemptAt: '2026-12-21T17:49:00+05:30',
      lastError: null,
      channels: { inApp: { status: 'SENT', at: '2026-12-21T17:45:00+05:30' } },
    });
    expect(await store.listPendingAlerts('2026-12-21T17:55:00+05:30')).toHaveLength(0);
  });
});

describe('ranker & policy edge branches', () => {
  it('ensures recommended backup is included even if outside the first 3 departures', () => {
    const candidates: TimetableItem[] = [
      { stationDate: 'CNB#2026-12-21', schedDep: '2026-12-21T19:15:00+05:30', trainNo: 'A', platform: '1', stopsAfter: ['PRYJ'] },
      { stationDate: 'CNB#2026-12-21', schedDep: '2026-12-21T19:20:00+05:30', trainNo: 'B', platform: '2', stopsAfter: ['PRYJ'] },
      { stationDate: 'CNB#2026-12-21', schedDep: '2026-12-21T19:25:00+05:30', trainNo: 'C', platform: '3', stopsAfter: ['PRYJ'] },
      { stationDate: 'CNB#2026-12-21', schedDep: '2026-12-21T20:20:00+05:30', trainNo: 'D', platform: '4', stopsAfter: ['PRYJ'] },
    ];
    const res = rankBackups({
      leg1SchedArrIso: '2026-12-21T18:40:00+05:30',
      estimatedDelayMin: 35,
      dataAgeMin: 4,
      nowIso: '2026-12-21T17:50:00+05:30',
      originalLeg2TrainNo: '90002',
      originalLeg2SchedDepIso: '2026-12-21T19:10:00+05:30',
      destination: 'PRYJ',
      preset: 'standard',
      candidates,
    });
    expect(res.nextService?.trainNo).toBe('D');
    expect(res.backups.some((b) => b.trainNo === 'D')).toBe(true);
    expect(res.backups).toHaveLength(3);
  });

  it('covers RECOVERED cooldown suppression, risk delta re-alert, backup change re-alert, and null backup messages', () => {
    const risk: RiskResult = {
      pMiss: 0.05,
      pCatch: 0.95,
      muSlackMin: 12,
      scheduledSlackMin: 18,
      stalenessAdjustmentMin: 0.4,
      sigmaMin: 6,
      sigmaDataMin: 4,
      components: { sigma0Min: 3, horizonMin: 2, dataAgeMin: 1, transferMin: 3.5, leg2Min: 1 },
      confidence: 'HIGH',
      uncertain: false,
      dataAgeMin: 2,
      minutesToArrival: 40,
      transferMin: 12,
      leg2DelayMin: 0,
    };

    const recSuppressed = evaluateAlertPolicy({
      trip: {
        alertState: 'AT_RISK',
        pendingState: null,
        pendingCount: 0,
        hasAlerted: true,
        lastAlertAt: '2026-12-21T17:58:00+05:30',
        lastAlertRisk: 0.65,
        lastAlertBackupKey: '90004#2026-12-21T19:55',
        uncertainAlertedForObsAt: null,
        leg1: { trainNo: '90001', date: '2026-12-21', transferStation: 'CNB', schedArr: '2026-12-21T18:40:00+05:30' },
        leg2: { trainNo: '90002', schedDep: '2026-12-21T19:10:00+05:30', destination: 'PRYJ' },
      },
      risk,
      backup: null,
      nowIso: '2026-12-21T18:00:00+05:30',
      latestObsAt: '2026-12-21T17:58:00+05:30',
      delayMin: 5,
      transferStationName: 'Kanpur Central',
      alertIdFactory: () => 'id-1',
    });
    expect(recSuppressed.intent).toBeNull();
    expect(recSuppressed.reason).toBe('suppressed: cooldown');

    const deltaReAlert = evaluateAlertPolicy({
      trip: {
        alertState: 'AT_RISK',
        pendingState: null,
        pendingCount: 0,
        hasAlerted: true,
        lastAlertAt: '2026-12-21T17:40:00+05:30',
        lastAlertRisk: 0.52,
        lastAlertBackupKey: 'NONE',
        uncertainAlertedForObsAt: null,
        leg1: { trainNo: '90001', date: '2026-12-21', transferStation: 'CNB', schedArr: '2026-12-21T18:40:00+05:30' },
        leg2: { trainNo: '90002', schedDep: '2026-12-21T19:10:00+05:30', destination: 'PRYJ' },
      },
      risk: { ...risk, pMiss: 0.78 },
      backup: null,
      nowIso: '2026-12-21T18:00:00+05:30',
      latestObsAt: '2026-12-21T17:58:00+05:30',
      delayMin: 24,
      transferStationName: 'Kanpur Central',
      alertIdFactory: () => 'id-2',
    });
    expect(deltaReAlert.reason).toBe('alert: risk_rose_gt_20pct');

    const backupChange = evaluateAlertPolicy({
      trip: {
        alertState: 'AT_RISK',
        pendingState: null,
        pendingCount: 0,
        hasAlerted: true,
        lastAlertAt: '2026-12-21T17:40:00+05:30',
        lastAlertRisk: 0.65,
        lastAlertBackupKey: '90004#2026-12-21T19:55',
        uncertainAlertedForObsAt: null,
        leg1: { trainNo: '90001', date: '2026-12-21', transferStation: 'CNB', schedArr: '2026-12-21T18:40:00+05:30' },
        leg2: { trainNo: '90002', schedDep: '2026-12-21T19:10:00+05:30', destination: 'PRYJ' },
      },
      risk: { ...risk, pMiss: 0.68 },
      backup: { trainNo: '90005', dep: '20:15', schedDep: '2026-12-21T20:15:00+05:30', platform: '2', pCatch: 0.99, waitMin: 65 },
      nowIso: '2026-12-21T18:00:00+05:30',
      latestObsAt: '2026-12-21T17:58:00+05:30',
      delayMin: 22,
      transferStationName: 'Kanpur Central',
      alertIdFactory: () => 'id-3',
    });
    expect(backupChange.reason).toBe('alert: backup_changed');

    expect(
      buildAlertMessage({
        type: 'LIKELY_MISSED',
        leg1TrainNo: '90001',
        leg2SchedDepIso: '2026-12-21T19:10:00+05:30',
        transferStationName: 'Kanpur Central',
        delayMin: 30,
        dataAgeMin: 2,
        pMiss: 0.95,
        backup: null,
      })
    ).toContain('No later train');
    expect(
      buildAlertMessage({
        type: 'UNCERTAIN',
        leg1TrainNo: '90001',
        leg2SchedDepIso: '2026-12-21T19:10:00+05:30',
        transferStationName: 'Kanpur Central',
        delayMin: 14,
        dataAgeMin: 15,
        pMiss: 0.45,
        backup: null,
      })
    ).toContain('No later train');
  });
});
