import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import {
  ConditionalCheckFailedError,
  LiveAdapter,
  addMinutesIso,
  buildLiveTrainKey,
  buildStationDateKey,
  createHttpLiveFeedFetcher,
  createOutboxAlertRecord,
  epochMsToIstIso,
  evaluateTrip,
  type AlertRecord,
  type LiveFeedFetcher,
  type ObservationRecord,
  type TimetableItem,
  type TripRecord,
} from '@fog-mode/core';
import { loadStaticData } from '../dataLoader.js';
import { createDynamoStoreFromEnv } from '../dynamoStore.js';
import { emitDecisionLog, emitEmfMetric } from '../observability.js';

const store = createDynamoStoreFromEnv();
const ssm = new SSMClient({});
const LIVE_RAIL_API_URL = process.env.LIVE_RAIL_API_URL ?? '';
const LIVE_RAIL_API_KEY_PARAM = process.env.LIVE_RAIL_API_KEY_PARAM ?? '';
const LIVE_RAIL_API_KEY_HEADER = process.env.LIVE_RAIL_API_KEY_HEADER ?? 'x-api-key';

let cachedApiKey: string | undefined;
let apiKeyLoaded = false;

async function getLiveFetcher(): Promise<LiveFeedFetcher | null> {
  if (!LIVE_RAIL_API_URL) return null;
  if (!apiKeyLoaded && LIVE_RAIL_API_KEY_PARAM) {
    try {
      const res = await ssm.send(
        new GetParameterCommand({ Name: LIVE_RAIL_API_KEY_PARAM, WithDecryption: true })
      );
      cachedApiKey = res.Parameter?.Value;
    } catch (err) {
      console.warn('Could not load LIVE_RAIL_API_KEY_PARAM from SSM', String(err));
    } finally {
      apiKeyLoaded = true;
    }
  }
  return createHttpLiveFeedFetcher({
    endpointUrl: LIVE_RAIL_API_URL,
    apiKey: cachedApiKey,
    apiKeyHeader: LIVE_RAIL_API_KEY_HEADER,
    timeoutMs: 5000,
  });
}

/**
 * Scheduled every minute by EventBridge Scheduler.
 * Loads due ACTIVE live trips, fetches one observation per unique trainKey
 * (via LiveAdapter if configured, otherwise reading latest persisted observation),
 * evaluates each trip with the shared fog-core pipeline, and atomically
 * writes trip state + PENDING alert outbox record (zero direct SNS calls).
 */
export async function handler(): Promise<{ evaluated: number; alertsCreated: number }> {
  const nowIso = epochMsToIstIso(Date.now());
  const staticData = loadStaticData();
  const dueTrips = await store.listDueTrips(nowIso, 100);
  const liveFetcher = dueTrips.length > 0 ? await getLiveFetcher() : null;

  // Deduplicate observations per unique trainKey
  const obsCache = new Map<string, ObservationRecord | null>();
  const timetableCache = new Map<string, TimetableItem[]>();

  let evaluated = 0;
  let alertsCreated = 0;

  for (const trip of dueTrips) {
    const trainKey = buildLiveTrainKey(trip.leg1.trainNo, trip.leg1.date);
    if (!obsCache.has(trainKey)) {
      const previous = await store.getLatestObservation(trainKey, nowIso);
      if (liveFetcher) {
        const adapter = new LiveAdapter(trip.leg1.trainNo, trip.leg1.date, liveFetcher, previous);
        const refreshed = await adapter.refresh(nowIso);
        if (refreshed.fetchedFresh && refreshed.observation) {
          await store.putObservation(refreshed.observation);
        } else if (refreshed.error) {
          console.warn(
            JSON.stringify({ event: 'live_feed_fallback', trainKey, error: refreshed.error })
          );
        }
        obsCache.set(trainKey, refreshed.observation);
      } else {
        obsCache.set(trainKey, previous);
      }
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
