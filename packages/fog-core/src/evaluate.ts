import { randomUUID } from 'node:crypto';
import { predictArrival } from './arrival.js';
import { POLICY_CONFIG } from './config.js';
import { roundTo } from './math.js';
import { evaluateAlertPolicy } from './policy.js';
import { rankBackups } from './ranker.js';
import { calculateRisk } from './risk.js';
import { buildExplanation } from './templates.js';
import { buildBackupKey, diffMinutes } from './time.js';
import type {
  CorridorSegment,
  EvalHistoryPoint,
  EvaluationResponse,
  ObservationRecord,
  TimetableItem,
  TripRecord,
} from './types.js';

export interface EvaluateTripInput {
  trip: TripRecord;
  nowIso: string;
  observation: ObservationRecord | null;
  candidates: TimetableItem[];
  candidateObservations?: Record<string, ObservationRecord | undefined>;
  segments?: CorridorSegment[];
  transferStationName?: string;
  leg2Observation?: ObservationRecord | null;
  alertIdFactory?: () => string;
}

export interface EvaluateTripOutput {
  evaluation: EvaluationResponse;
  updatedTrip: TripRecord;
}

/**
 * Single shared evaluation pipeline used by the API, replay runner, and monitor Lambda.
 * Pure function: performs zero AWS or network calls.
 */
export function evaluateTrip(input: EvaluateTripInput): EvaluateTripOutput {
  const {
    trip,
    nowIso,
    observation,
    candidates,
    candidateObservations,
    segments,
    leg2Observation,
  } = input;
  const transferStationName = input.transferStationName ?? trip.leg1.transferStation;
  const alertIdFactory = input.alertIdFactory ?? (() => randomUUID());

  // 1. Route-aware ETA / delay estimation
  const arrival = predictArrival({
    schedArrIso: trip.leg1.schedArr,
    transferStation: trip.leg1.transferStation,
    observation,
    segments,
  });

  // 2. Closed-form connection risk
  const scheduledWindowMin = diffMinutes(trip.leg2.schedDep, trip.leg1.schedArr);
  const dataAgeMin = observation ? Math.max(0, diffMinutes(nowIso, observation.observedAt)) : 0;
  const minutesToArrival = Math.max(0, diffMinutes(trip.leg1.schedArr, nowIso));
  const leg2DelayMin = leg2Observation ? Math.max(0, leg2Observation.delayMin) : 0;

  const risk = calculateRisk({
    scheduledWindowMin,
    estimatedDelayMin: arrival.predictedDelayMin,
    leg2DelayMin,
    dataAgeMin,
    minutesToArrival,
    preset: trip.preset,
    stationWalkAddOnMin: trip.stationWalkAddOnMin,
  });

  // 3. Fallback ranker using the same risk function
  const ranked = rankBackups({
    leg1SchedArrIso: trip.leg1.schedArr,
    estimatedDelayMin: arrival.predictedDelayMin,
    dataAgeMin,
    nowIso,
    originalLeg2TrainNo: trip.leg2.trainNo,
    originalLeg2SchedDepIso: trip.leg2.schedDep,
    destination: trip.leg2.destination,
    preset: trip.preset,
    stationWalkAddOnMin: trip.stationWalkAddOnMin,
    candidates,
    candidateObservations,
  });

  // 4. Alert policy
  const policy = evaluateAlertPolicy({
    trip,
    risk,
    backup: ranked.nextService,
    nowIso,
    latestObsAt: observation?.observedAt ?? null,
    delayMin: arrival.predictedDelayMin,
    transferStationName,
    alertIdFactory,
  });

  const explanation = buildExplanation({
    trainNo: trip.leg1.trainNo,
    delayMin: arrival.predictedDelayMin,
    scheduledSlackMin: risk.scheduledSlackMin,
    stalenessAdjustmentMin: risk.stalenessAdjustmentMin,
    expectedSlackMin: risk.muSlackMin,
    sigmaMin: risk.sigmaMin,
    dataAgeMin: risk.dataAgeMin,
    uncertain: risk.uncertain,
    arrivalFallbackNote: arrival.method === 'persistence_fallback' ? arrival.note : undefined,
  });

  const evaluation: EvaluationResponse = {
    tripId: trip.tripId,
    evaluatedAt: nowIso,
    state: policy.confirmedState,
    uncertain: risk.uncertain,
    pMiss: roundTo(risk.pMiss, 2),
    pCatch: roundTo(risk.pCatch, 2),
    confidence: risk.confidence,
    mode: trip.mode,
    scenarioId: trip.scenarioId,
    modelEstimateNote: 'Model-estimated probability (not yet calibrated against historical trips).',
    inputs: {
      delayMin: roundTo(arrival.predictedDelayMin, 1),
      reportedDelayMin: roundTo(arrival.reportedDelayMin, 1),
      dataAgeMin: roundTo(risk.dataAgeMin, 1),
      minutesToArrival: roundTo(risk.minutesToArrival, 1),
      preset: trip.preset,
      transferMin: risk.transferMin,
      lastStation: arrival.lastStation,
      arrivalMethod: arrival.method,
    },
    slack: {
      scheduledMin: roundTo(risk.scheduledSlackMin, 1),
      expectedMin: roundTo(risk.muSlackMin, 1),
      stalenessAdjustmentMin: roundTo(risk.stalenessAdjustmentMin, 1),
      sigmaMin: roundTo(risk.sigmaMin, 1),
      sigmaDataMin: roundTo(risk.sigmaDataMin, 1),
      sigmaComponents: {
        baseMin: roundTo(risk.components.sigma0Min, 1),
        horizonMin: roundTo(risk.components.horizonMin, 1),
        dataAgeMin: roundTo(risk.components.dataAgeMin, 1),
        transferMin: roundTo(risk.components.transferMin, 1),
        leg2Min: roundTo(risk.components.leg2Min, 1),
      },
    },
    nextService: ranked.nextService,
    backups: ranked.backups,
    explanation,
    decisionReason: policy.reason,
    alert: policy.intent,
  };

  // Append history point (capped at maxHistoryPoints)
  const historyPoint: EvalHistoryPoint = {
    t: nowIso,
    delayMin: roundTo(arrival.predictedDelayMin, 1),
    pMiss: roundTo(risk.pMiss, 2),
    state: policy.confirmedState,
    uncertain: risk.uncertain,
  };
  const nextHistory = [...trip.evalHistory, historyPoint].slice(-POLICY_CONFIG.maxHistoryPoints);

  const hasNewAlert = policy.intent !== null;
  const backupKey = ranked.nextService
    ? buildBackupKey(ranked.nextService.trainNo, ranked.nextService.schedDep)
    : 'NONE';

  const updatedTrip: TripRecord = {
    ...trip,
    alertState: policy.confirmedState,
    pendingState: policy.pendingState,
    pendingCount: policy.pendingCount,
    alertSeq: hasNewAlert ? trip.alertSeq + 1 : trip.alertSeq,
    hasAlerted: trip.hasAlerted || hasNewAlert,
    lastAlertAt: hasNewAlert ? nowIso : trip.lastAlertAt,
    lastAlertRisk: hasNewAlert ? roundTo(risk.pMiss, 2) : trip.lastAlertRisk,
    lastAlertBackupKey: hasNewAlert ? backupKey : trip.lastAlertBackupKey,
    uncertainAlertedForObsAt: policy.markUncertainForObsAt,
    lastEval: evaluation,
    evalHistory: nextHistory,
    updatedAt: nowIso,
  };

  return { evaluation, updatedTrip };
}
