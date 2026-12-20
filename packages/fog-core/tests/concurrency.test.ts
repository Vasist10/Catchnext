import { describe, expect, it } from 'vitest';
import {
  ConditionalCheckFailedError,
  InMemoryFogStore,
  createOutboxAlertRecord,
} from '../src/store.js';
import type { TripRecord } from '../src/types.js';

describe('concurrency — 20 parallel alert transitions', () => {
  it('creates exactly one alert/outbox item when 20 evaluators race on the same version', async () => {
    const store = new InMemoryFogStore();
    const trip: TripRecord = {
      tripId: 'concurrent-trip-1',
      status: 'ACTIVE',
      version: 5,
      nextEvalAt: '2026-12-21T18:00:00+05:30',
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
      alertState: 'WATCH',
      pendingState: 'AT_RISK',
      pendingCount: 1,
      alertSeq: 0,
      hasAlerted: false,
      lastAlertAt: null,
      lastAlertRisk: null,
      lastAlertBackupKey: null,
      uncertainAlertedForObsAt: null,
      lastEval: null,
      evalHistory: [],
      createdAt: '2026-12-21T17:40:00+05:30',
      updatedAt: '2026-12-21T17:58:00+05:30',
      expiresAt: 1800000000,
    };

    await store.putTrip(trip);

    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) => {
        const alert = createOutboxAlertRecord({
          tripId: trip.tripId,
          seq: 1,
          alertId: `stable-alert-${i}`,
          type: 'AT_RISK',
          state: 'AT_RISK',
          uncertain: false,
          pMiss: 0.67,
          message: 'Train 90001 is 20 min late.',
          backup: null,
          createdAtIso: '2026-12-21T18:00:00+05:30',
        });
        const updatedTrip: TripRecord = {
          ...trip,
          alertState: 'AT_RISK',
          pendingState: null,
          pendingCount: 0,
          alertSeq: 1,
          hasAlerted: true,
        };
        return store.commitTripEvaluation(5, updatedTrip, alert);
      })
    );

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(19);
    for (const r of rejected) {
      expect((r as PromiseRejectedResult).reason).toBeInstanceOf(ConditionalCheckFailedError);
    }

    const alerts = await store.listAlerts(trip.tripId);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.deliveryStatus).toBe('PENDING');

    const persistedTrip = await store.getTrip(trip.tripId);
    expect(persistedTrip?.version).toBe(6);
    expect(persistedTrip?.alertState).toBe('AT_RISK');
  });
});
