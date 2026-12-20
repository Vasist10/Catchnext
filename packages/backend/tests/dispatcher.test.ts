import {
  InMemoryFogStore,
  addMinutesIso,
  createOutboxAlertRecord,
  type TripRecord,
} from '@fog-mode/core';
import { describe, expect, it } from 'vitest';
import { dispatchPendingAlerts } from '../src/dispatcher.js';

function makeTrip(tripId: string): TripRecord {
  return {
    tripId,
    status: 'ACTIVE',
    version: 2,
    nextEvalAt: '2026-12-21T18:00:00+05:30',
    mode: 'live',
    leg1: { trainNo: '90001', date: '2026-12-21', transferStation: 'CNB', schedArr: '2026-12-21T18:40:00+05:30' },
    leg2: { trainNo: '90002', schedDep: '2026-12-21T19:10:00+05:30', destination: 'PRYJ' },
    preset: 'standard',
    alertState: 'AT_RISK',
    pendingState: null,
    pendingCount: 0,
    alertSeq: 1,
    hasAlerted: true,
    lastAlertAt: '2026-12-21T18:00:00+05:30',
    lastAlertRisk: 0.67,
    lastAlertBackupKey: '90004#2026-12-21T19:55',
    uncertainAlertedForObsAt: null,
    lastEval: null,
    evalHistory: [],
    createdAt: '2026-12-21T17:40:00+05:30',
    updatedAt: '2026-12-21T18:00:00+05:30',
    expiresAt: 1800000000,
  };
}

describe('notification dispatcher', () => {
  it('claims pending alert and marks it SENT on publish success', async () => {
    const store = new InMemoryFogStore();
    const trip = makeTrip('trip-d1');
    await store.putTrip({ ...trip, version: 1 });
    const alert = createOutboxAlertRecord({
      tripId: trip.tripId,
      seq: 1,
      alertId: 'a-1',
      type: 'AT_RISK',
      state: 'AT_RISK',
      uncertain: false,
      pMiss: 0.67,
      message: 'Test alert',
      backup: null,
      createdAtIso: '2026-12-21T18:00:00+05:30',
    });
    await store.commitTripEvaluation(1, trip, alert);

    const summary = await dispatchPendingAlerts(
      store,
      { publish: async () => ({ channel: 'sns', messageId: 'msg-123' }) },
      '2026-12-21T18:00:00+05:30'
    );
    expect(summary).toEqual({ claimed: 1, sent: 1, retried: 0, failed: 0 });
    const [stored] = await store.listAlerts(trip.tripId);
    expect(stored?.deliveryStatus).toBe('SENT');
    expect(stored?.attemptCount).toBe(1);
    expect(stored?.channels.sns?.status).toBe('SENT');
  });

  it('retries with backoff and moves to FAILED after 3 failed attempts', async () => {
    const store = new InMemoryFogStore();
    const trip = makeTrip('trip-d2');
    await store.putTrip({ ...trip, version: 1 });
    const alert = createOutboxAlertRecord({
      tripId: trip.tripId,
      seq: 1,
      alertId: 'a-2',
      type: 'AT_RISK',
      state: 'AT_RISK',
      uncertain: false,
      pMiss: 0.67,
      message: 'Test alert',
      backup: null,
      createdAtIso: '2026-12-21T18:00:00+05:30',
    });
    await store.commitTripEvaluation(1, trip, alert);

    const failing = {
      publish: async () => {
        throw new Error('SNS transient error');
      },
    };

    const t0 = '2026-12-21T18:00:00+05:30';
    expect(await dispatchPendingAlerts(store, failing, t0)).toEqual({
      claimed: 1,
      sent: 0,
      retried: 1,
      failed: 0,
    });
    let [stored] = await store.listAlerts(trip.tripId);
    expect(stored?.deliveryStatus).toBe('RETRY_WAIT');

    const t1 = addMinutesIso(t0, 5);
    expect(await dispatchPendingAlerts(store, failing, t1)).toEqual({
      claimed: 1,
      sent: 0,
      retried: 1,
      failed: 0,
    });
    [stored] = await store.listAlerts(trip.tripId);
    expect(stored?.deliveryStatus).toBe('RETRY_WAIT');

    const t2 = addMinutesIso(t1, 10);
    expect(await dispatchPendingAlerts(store, failing, t2)).toEqual({
      claimed: 1,
      sent: 0,
      retried: 0,
      failed: 1,
    });
    [stored] = await store.listAlerts(trip.tripId);
    expect(stored?.deliveryStatus).toBe('FAILED');
    expect(stored?.attemptCount).toBe(3);
  });
});
