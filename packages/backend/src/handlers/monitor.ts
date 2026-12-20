import {
  ConditionalCheckFailedError,
  addMinutesIso,
  buildLiveTrainKey,
  buildStationDateKey,
  createOutboxAlertRecord,
  epochMsToIstIso,
  evaluateTrip,
  type AlertRecord,
  type ObservationRecord,
  type TimetableItem,
  type TripRecord,
} from '@fog-mode/core';
import { loadStaticData } from '../dataLoader.js';
import { createDynamoStoreFromEnv } from '../dynamoStore.js';
import { emitDecisionLog, emitEmfMetric } from '../observability.js';

const store = createDynamoStoreFromEnv();

/**
 * Scheduled every minute by EventBridge Scheduler.
 * Loads due ACTIVE live trips, fetches one observation per unique trainKey,
 * evaluates each trip with the shared fog-core pipeline, and atomically
 * writes trip state + PENDING alert outbox record (zero direct SNS calls).
 */
export async function handler(): Promise<{ evaluated: number; alertsCreated: number }> {
  const nowIso = epochMsToIstIso(Date.now());
  const staticData = loadStaticData();
  const dueTrips = await store.listDueTrips(nowIso, 100);

  // Deduplicate observations per unique trainKey
  const obsCache = new Map<string, ObservationRecord | null>();
  const timetableCache = new Map<string, TimetableItem[]>();

  let evaluated = 0;
  let alertsCreated = 0;

  for (const trip of dueTrips) {
    const trainKey = buildLiveTrainKey(trip.leg1.trainNo, trip.leg1.date);
    if (!obsCache.has(trainKey)) {
      obsCache.set(trainKey, await store.getLatestObservation(trainKey, nowIso));
    }
    const observation = obsCache.get(trainKey) ?? null;

    const stationDate = buildStationDateKey(trip.leg1.transferStation, trip.leg1.date);
    if (!timetableCache.has(stationDate)) {
      timetableCache.set(
        stationDate,
        await store.queryTimetable(stationDate, trip.leg1.schedArr, addMinutesIso(trip.leg1.schedArr, 300))
      );
    }
    const candidates = timetableCache.get(stationDate) ?? [];
    const transferName =
      staticData.stationMap.get(trip.leg1.transferStation.toUpperCase())?.name ??
      trip.leg1.transferStation;

    const t0 = Date.now();
    const { evaluation, updatedTrip } = evaluateTrip({
      trip,
      nowIso,
      observation,
      candidates,
      segments: staticData.corridor.segments,
      transferStationName: transferName,
    });
    const latencyMs = Date.now() - t0;

    const nextTrip: TripRecord = {
      ...updatedTrip,
      nextEvalAt: addMinutesIso(nowIso, 1),
    };

    let outboxAlert: AlertRecord | null = null;
    if (evaluation.alert) {
      outboxAlert = createOutboxAlertRecord({
        tripId: trip.tripId,
        seq: nextTrip.alertSeq,
        alertId: evaluation.alert.alertId,
        type: evaluation.alert.type,
        state: evaluation.alert.state,
        uncertain: evaluation.alert.uncertain,
        pMiss: evaluation.alert.pMiss,
        message: evaluation.alert.message,
        backup: evaluation.alert.backup,
        createdAtIso: nowIso,
      });
    }

    try {
      await store.commitTripEvaluation(trip.version, nextTrip, outboxAlert);
      emitDecisionLog(evaluation, latencyMs);
      emitEmfMetric('FogMode', [
        { name: 'Evaluations', unit: 'Count', value: 1 },
        { name: 'StaleEvaluations', unit: 'Count', value: evaluation.uncertain ? 1 : 0 },
        { name: 'EvalLatencyMs', unit: 'Milliseconds', value: latencyMs },
      ]);
      evaluated += 1;
      if (outboxAlert) alertsCreated += 1;
    } catch (err) {
      if (err instanceof ConditionalCheckFailedError) {
        console.log(JSON.stringify({ event: 'monitor_conflict_skipped', tripId: trip.tripId }));
        continue;
      }
      throw err;
    }
  }

  return { evaluated, alertsCreated };
}
