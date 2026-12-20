import {
  ConditionalCheckFailedError,
  ReplayAdapter,
  addMinutesIso,
  buildReplayTicks,
  buildStationDateKey,
  createOutboxAlertRecord,
  epochMsToIstIso,
  evaluateTrip,
  parseIsoToEpochMs,
  type AlertRecord,
  type FogStore,
  type TripRecord,
} from '@fog-mode/core';
import { loadStaticData } from './dataLoader.js';
import { emitDecisionLog, emitEmfMetric } from './observability.js';

export interface ReplayStepResult {
  tripId: string;
  processedTicks: number;
  completed: boolean;
  alertsCreated: number;
  stopped: boolean;
}

/**
 * Advances a replay trip along its virtual clock up to workerNowIso.
 * Bounded by `maxTicksPerBatch` so a single Lambda invocation stays fast and
 * checkpoints progress after each tick. Safe/idempotent on retry via optimistic concurrency.
 */
export async function runReplayStep(
  store: FogStore,
  tripId: string,
  workerNowIso: string,
  options: { maxTicksPerBatch?: number; runToCompletion?: boolean } = {}
): Promise<ReplayStepResult> {
  const staticData = loadStaticData();
  const maxTicks = options.maxTicksPerBatch ?? 30;
  let processedTicks = 0;
  let alertsCreated = 0;

  for (let i = 0; i < maxTicks; i++) {
    const trip = await store.getTrip(tripId);
    if (!trip || trip.mode !== 'replay' || trip.status !== 'ACTIVE' || trip.replayCompleted) {
      return {
        tripId,
        processedTicks,
        completed: Boolean(trip?.replayCompleted),
        alertsCreated,
        stopped: trip?.status !== 'ACTIVE',
      };
    }

    const scenario = staticData.scenarioMap.get(trip.scenarioId ?? '');
    if (!scenario) {
      return { tripId, processedTicks, completed: true, alertsCreated, stopped: true };
    }

    const adapter = new ReplayAdapter(scenario, trip.tripId, trip.leg1.trainNo);
    const ticks = buildReplayTicks(scenario);
    const startIndex = (trip.replayLastEventIndex ?? -1) + 1;
    if (startIndex >= ticks.length) {
      const doneTrip: TripRecord = {
        ...trip,
        replayCompleted: true,
        status: 'COMPLETED',
        updatedAt: workerNowIso,
      };
      try {
        await store.commitTripEvaluation(trip.version, doneTrip, null);
      } catch (err) {
        if (!(err instanceof ConditionalCheckFailedError)) throw err;
      }
      return { tripId, processedTicks, completed: true, alertsCreated, stopped: false };
    }

    const speed = trip.replaySpeed ?? 60;
    const startedAt = trip.replayStartedAt ?? workerNowIso;
    const virtualNowIso = options.runToCompletion
      ? scenario.virtualEnd
      : adapter.getVirtualNow(workerNowIso, startedAt, speed);
    const nextTickIso = ticks[startIndex]!;

    if (parseIsoToEpochMs(nextTickIso) > parseIsoToEpochMs(virtualNowIso)) {
      // Not due yet according to virtual clock
      return { tripId, processedTicks, completed: false, alertsCreated, stopped: false };
    }

    // Persist any newly emitted observations up to this tick
    const newObs = adapter.getNewReportsBetween(trip.replayCursorTime ?? null, nextTickIso);
    for (const obs of newObs) {
      await store.putObservation(obs);
    }

    const latestObs = adapter.getObservation(nextTickIso);
    const stationDate = buildStationDateKey(trip.leg1.transferStation, trip.leg1.date);
    const fromIso = trip.leg1.schedArr;
    const toIso = addMinutesIso(fromIso, 300);
    const candidates = await store.queryTimetable(stationDate, fromIso, toIso);
    const transferName =
      staticData.stationMap.get(trip.leg1.transferStation.toUpperCase())?.name ??
      trip.leg1.transferStation;

    const t0 = Date.now();
    const { evaluation, updatedTrip } = evaluateTrip({
      trip,
      nowIso: nextTickIso,
      observation: latestObs,
      candidates,
      segments: staticData.corridor.segments,
      transferStationName: transferName,
    });
    const latencyMs = Date.now() - t0;

    const isLastTick = startIndex === ticks.length - 1;
    const tripToCommit: TripRecord = {
      ...updatedTrip,
      replayCursorTime: nextTickIso,
      replayLastEventIndex: startIndex,
      replayCompleted: isLastTick,
      status: isLastTick ? 'COMPLETED' : updatedTrip.status,
      nextEvalAt: isLastTick ? nextTickIso : ticks[startIndex + 1]!,
    };

    let outboxAlert: AlertRecord | null = null;
    if (evaluation.alert) {
      outboxAlert = createOutboxAlertRecord({
        tripId: trip.tripId,
        seq: tripToCommit.alertSeq,
        alertId: evaluation.alert.alertId,
        type: evaluation.alert.type,
        state: evaluation.alert.state,
        uncertain: evaluation.alert.uncertain,
        pMiss: evaluation.alert.pMiss,
        message: evaluation.alert.message,
        backup: evaluation.alert.backup,
        createdAtIso: nextTickIso,
        nextAttemptAtIso: workerNowIso,
      });
    }

    try {
      await store.commitTripEvaluation(trip.version, tripToCommit, outboxAlert);
      emitDecisionLog(evaluation, latencyMs);
      emitEmfMetric('FogMode', [
        { name: 'Evaluations', unit: 'Count', value: 1 },
        { name: 'StaleEvaluations', unit: 'Count', value: evaluation.uncertain ? 1 : 0 },
        { name: 'EvalLatencyMs', unit: 'Milliseconds', value: latencyMs },
      ]);
      processedTicks += 1;
      if (outboxAlert) alertsCreated += 1;
      if (isLastTick) {
        return { tripId, processedTicks, completed: true, alertsCreated, stopped: false };
      }
    } catch (err) {
      if (err instanceof ConditionalCheckFailedError) {
        // Another worker updated the trip concurrently (e.g., preset change or restart); reload and continue
        continue;
      }
      throw err;
    }
  }

  return { tripId, processedTicks, completed: false, alertsCreated, stopped: false };
}

/**
 * Performs an immediate single evaluation of a trip (used on trip creation and live preset switch).
 */
export async function evaluateTripOnceNow(
  store: FogStore,
  tripId: string,
  evalTimeIso: string
): Promise<TripRecord | null> {
  const staticData = loadStaticData();
  const maxRetries = 3;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const trip = await store.getTrip(tripId);
    if (!trip) return null;

    let latestObs = null;
    if (trip.mode === 'replay') {
      const scenario = staticData.scenarioMap.get(trip.scenarioId ?? '');
      if (scenario) {
        const adapter = new ReplayAdapter(scenario, trip.tripId, trip.leg1.trainNo);
        const obs = adapter.getObservation(evalTimeIso);
        if (obs) {
          await store.putObservation(obs);
          latestObs = obs;
        }
      }
    } else {
      latestObs = await store.getLatestObservation(`${trip.leg1.trainNo}#${trip.leg1.date}`, evalTimeIso);
    }

    const stationDate = buildStationDateKey(trip.leg1.transferStation, trip.leg1.date);
    const candidates = await store.queryTimetable(
      stationDate,
      trip.leg1.schedArr,
      addMinutesIso(trip.leg1.schedArr, 300)
    );
    const transferName =
      staticData.stationMap.get(trip.leg1.transferStation.toUpperCase())?.name ??
      trip.leg1.transferStation;

    const t0 = Date.now();
    const { evaluation, updatedTrip } = evaluateTrip({
      trip,
      nowIso: evalTimeIso,
      observation: latestObs,
      candidates,
      segments: staticData.corridor.segments,
      transferStationName: transferName,
    });
    const latencyMs = Date.now() - t0;

    let outboxAlert: AlertRecord | null = null;
    if (evaluation.alert) {
      outboxAlert = createOutboxAlertRecord({
        tripId: trip.tripId,
        seq: updatedTrip.alertSeq,
        alertId: evaluation.alert.alertId,
        type: evaluation.alert.type,
        state: evaluation.alert.state,
        uncertain: evaluation.alert.uncertain,
        pMiss: evaluation.alert.pMiss,
        message: evaluation.alert.message,
        backup: evaluation.alert.backup,
        createdAtIso: evalTimeIso,
        nextAttemptAtIso: epochMsToIstIso(Date.now()),
      });
    }

    try {
      await store.commitTripEvaluation(trip.version, updatedTrip, outboxAlert);
      emitDecisionLog(evaluation, latencyMs);
      return await store.getTrip(tripId);
    } catch (err) {
      if (err instanceof ConditionalCheckFailedError && attempt < maxRetries - 1) {
        continue;
      }
      throw err;
    }
  }
  return await store.getTrip(tripId);
}
