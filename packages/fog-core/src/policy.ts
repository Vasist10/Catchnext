import { POLICY_CONFIG } from './config.js';
import { buildAlertMessage } from './templates.js';
import { buildBackupKey, diffMinutes } from './time.js';
import {
  STATE_RANK,
  type AlertIntent,
  type AlertMessageType,
  type AlertState,
  type BackupOption,
  type RiskResult,
  type TripRecord,
} from './types.js';

export interface PolicyEvaluationResult {
  rawState: AlertState;
  confirmedState: AlertState;
  pendingState: AlertState | null;
  pendingCount: number;
  atRiskEnterLine: number;
  intent: AlertIntent | null;
  reason: string;
  markUncertainForObsAt: string | null;
}

/**
 * Determine the target state given P(miss), adaptive AT_RISK threshold,
 * and current confirmed state (applying hysteresis exit margins).
 */
export function stateForRisk(
  pMiss: number,
  atRiskEnterLine: number,
  currentState: AlertState
): AlertState {
  const { watchEnter, likelyMissedEnter, exitMargin } = POLICY_CONFIG;

  // Thresholds adjusted downward by exitMargin when already in that state or higher
  const currentRank = STATE_RANK[currentState];
  const likelyLine = currentRank >= STATE_RANK.LIKELY_MISSED ? likelyMissedEnter - exitMargin : likelyMissedEnter;
  const atRiskLine = currentRank >= STATE_RANK.AT_RISK ? atRiskEnterLine - exitMargin : atRiskEnterLine;
  const watchLine = currentRank >= STATE_RANK.WATCH ? watchEnter - exitMargin : watchEnter;

  if (pMiss >= likelyLine) return 'LIKELY_MISSED';
  if (pMiss >= atRiskLine) return 'AT_RISK';
  if (pMiss >= watchLine) return 'WATCH';
  return 'OK';
}

/**
 * Apply the two-reading confirmation rule for escalations.
 * De-escalations happen immediately once hysteresis exit margin is cleared.
 */
export function confirmStateTransition(
  rawState: AlertState,
  currentState: AlertState,
  pendingState: AlertState | null,
  pendingCount: number
): {
  confirmedState: AlertState;
  pendingState: AlertState | null;
  pendingCount: number;
  awaitingSecondReading: boolean;
} {
  const rawRank = STATE_RANK[rawState];
  const curRank = STATE_RANK[currentState];

  if (rawRank > curRank) {
    // Escalation requires confirmReadings consecutive readings at or above the new state
    // (or a higher state while waiting).
    const nextPending =
      pendingState !== null && STATE_RANK[rawState] >= STATE_RANK[pendingState]
        ? pendingState === rawState
          ? rawState
          : rawState
        : rawState;
    const sameOrHigherPending = pendingState !== null && STATE_RANK[rawState] >= STATE_RANK[pendingState];
    const nextCount = sameOrHigherPending ? pendingCount + 1 : 1;

    if (nextCount >= POLICY_CONFIG.confirmReadings) {
      // If we escalated across multiple levels (e.g., pending was AT_RISK and now LIKELY_MISSED),
      // confirm the lower of pendingState and rawState so we still require 2 readings at LIKELY_MISSED
      // unless both were LIKELY_MISSED.
      const targetState =
        pendingState !== null && STATE_RANK[rawState] > STATE_RANK[pendingState]
          ? pendingState
          : nextPending;
      return {
        confirmedState: targetState,
        pendingState: STATE_RANK[rawState] > STATE_RANK[targetState] ? rawState : null,
        pendingCount: STATE_RANK[rawState] > STATE_RANK[targetState] ? 1 : 0,
        awaitingSecondReading: false,
      };
    }

    return {
      confirmedState: currentState,
      pendingState: rawState,
      pendingCount: nextCount,
      awaitingSecondReading: true,
    };
  }

  // At or below current state: clear pending escalation, apply de-escalation immediately
  return {
    confirmedState: rawState,
    pendingState: null,
    pendingCount: 0,
    awaitingSecondReading: false,
  };
}

export interface EvaluatePolicyInput {
  trip: Pick<
    TripRecord,
    | 'alertState'
    | 'pendingState'
    | 'pendingCount'
    | 'hasAlerted'
    | 'lastAlertAt'
    | 'lastAlertRisk'
    | 'lastAlertBackupKey'
    | 'uncertainAlertedForObsAt'
    | 'leg1'
    | 'leg2'
  >;
  risk: RiskResult;
  backup: BackupOption | null;
  nowIso: string;
  latestObsAt: string | null;
  delayMin: number;
  transferStationName: string;
  alertIdFactory: () => string;
}

export function evaluateAlertPolicy(input: EvaluatePolicyInput): PolicyEvaluationResult {
  const { trip, risk, backup, nowIso, latestObsAt } = input;

  // Rule 3: Warn earlier when missing is costly (backup > 45 min away or none).
  const isFarOrMissingBackup = backup === null || backup.waitMin > POLICY_CONFIG.farBackupWaitMin;
  const atRiskEnterLine = isFarOrMissingBackup
    ? POLICY_CONFIG.atRiskEnterFarBackup
    : POLICY_CONFIG.atRiskEnter;

  // Rule 2: Hysteresis margins.
  const rawState = stateForRisk(risk.pMiss, atRiskEnterLine, trip.alertState);

  // Rule 1: Escalate after two consecutive readings.
  const confirmed = confirmStateTransition(
    rawState,
    trip.alertState,
    trip.pendingState,
    trip.pendingCount
  );

  const prevRank = STATE_RANK[trip.alertState];
  const nextRank = STATE_RANK[confirmed.confirmedState];
  const stateWorsened = nextRank > prevRank;
  const backupKey = backup ? buildBackupKey(backup.trainNo, backup.schedDep) : 'NONE';

  // Rule 4: Report silence once per observation episode when dataAge > 10 and P(miss) >= 0.25.
  const silenceEpisodeKey = latestObsAt ?? 'NO_OBS';
  const canSendUncertain =
    risk.uncertain &&
    risk.pMiss >= POLICY_CONFIG.uncertainMinPMiss &&
    trip.uncertainAlertedForObsAt !== silenceEpisodeKey;

  // Rule 6: Cooldown >= 5 min, except escalation to LIKELY_MISSED.
  const isLikelyMissedEscalation =
    confirmed.confirmedState === 'LIKELY_MISSED' && trip.alertState !== 'LIKELY_MISSED';
  const minutesSinceLastAlert =
    trip.lastAlertAt !== null ? diffMinutes(nowIso, trip.lastAlertAt) : Infinity;
  const cooldownAllows =
    isLikelyMissedEscalation || minutesSinceLastAlert >= POLICY_CONFIG.cooldownMin;

  // Rule 7: RECOVERED once when returning to OK after any alert.
  if (confirmed.confirmedState === 'OK' && trip.alertState !== 'OK' && trip.hasAlerted) {
    if (!cooldownAllows) {
      return {
        rawState,
        confirmedState: confirmed.confirmedState,
        pendingState: confirmed.pendingState,
        pendingCount: confirmed.pendingCount,
        atRiskEnterLine,
        intent: null,
        reason: 'suppressed: cooldown',
        markUncertainForObsAt: trip.uncertainAlertedForObsAt,
      };
    }

    const message = buildAlertMessage({
      type: 'RECOVERED',
      leg1TrainNo: trip.leg1.trainNo,
      leg2SchedDepIso: trip.leg2.schedDep,
      transferStationName: input.transferStationName,
      delayMin: input.delayMin,
      dataAgeMin: risk.dataAgeMin,
      pMiss: risk.pMiss,
      backup,
    });

    return {
      rawState,
      confirmedState: confirmed.confirmedState,
      pendingState: confirmed.pendingState,
      pendingCount: confirmed.pendingCount,
      atRiskEnterLine,
      intent: {
        alertId: input.alertIdFactory(),
        type: 'RECOVERED',
        state: confirmed.confirmedState,
        uncertain: risk.uncertain,
        pMiss: risk.pMiss,
        message,
        backup,
        reason: 'alert: recovered',
      },
      reason: 'alert: recovered',
      markUncertainForObsAt: trip.uncertainAlertedForObsAt,
    };
  }

  // Rule 5: Re-alert only on meaningful change.
  const riskRoseSignificantly =
    trip.lastAlertRisk !== null && risk.pMiss - trip.lastAlertRisk > POLICY_CONFIG.reAlertRiskDelta;
  const backupChanged =
    trip.hasAlerted &&
    nextRank >= STATE_RANK.AT_RISK &&
    trip.lastAlertBackupKey !== null &&
    backupKey !== trip.lastAlertBackupKey;

  const isAlertableState =
    confirmed.confirmedState === 'AT_RISK' || confirmed.confirmedState === 'LIKELY_MISSED';

  const shouldSendStateAlert =
    isAlertableState && (stateWorsened || riskRoseSignificantly || backupChanged || !trip.hasAlerted);

  if (!canSendUncertain && !shouldSendStateAlert) {
    let reason = 'no_alert: state_ok';
    if (confirmed.awaitingSecondReading) {
      reason = 'suppressed: awaiting second reading';
    } else if (confirmed.confirmedState === 'WATCH') {
      reason = 'no_alert: watch_only';
    } else if (isAlertableState) {
      reason = 'suppressed: no significant change';
    }
    return {
      rawState,
      confirmedState: confirmed.confirmedState,
      pendingState: confirmed.pendingState,
      pendingCount: confirmed.pendingCount,
      atRiskEnterLine,
      intent: null,
      reason,
      markUncertainForObsAt: trip.uncertainAlertedForObsAt,
    };
  }

  if (!cooldownAllows) {
    return {
      rawState,
      confirmedState: confirmed.confirmedState,
      pendingState: confirmed.pendingState,
      pendingCount: confirmed.pendingCount,
      atRiskEnterLine,
      intent: null,
      reason: 'suppressed: cooldown',
      markUncertainForObsAt: trip.uncertainAlertedForObsAt,
    };
  }

  // Rule 4: If a state alert fires at the same moment as UNCERTAIN, use the UNCERTAIN wording.
  let messageType: AlertMessageType;
  let reason: string;
  let markUncertainForObsAt = trip.uncertainAlertedForObsAt;

  if (canSendUncertain) {
    messageType = 'UNCERTAIN';
    reason = shouldSendStateAlert ? 'alert: uncertain_and_state_change' : 'alert: uncertain_silence';
    markUncertainForObsAt = silenceEpisodeKey;
  } else {
    messageType = confirmed.confirmedState === 'LIKELY_MISSED' ? 'LIKELY_MISSED' : 'AT_RISK';
    if (stateWorsened) {
      reason = `alert: state_worsened_to_${confirmed.confirmedState}`;
    } else if (riskRoseSignificantly) {
      reason = 'alert: risk_rose_gt_20pct';
    } else if (backupChanged) {
      reason = 'alert: backup_changed';
    } else {
      reason = `alert: entered_${confirmed.confirmedState}`;
    }
  }

  const message = buildAlertMessage({
    type: messageType,
    leg1TrainNo: trip.leg1.trainNo,
    leg2SchedDepIso: trip.leg2.schedDep,
    transferStationName: input.transferStationName,
    delayMin: input.delayMin,
    dataAgeMin: risk.dataAgeMin,
    pMiss: risk.pMiss,
    backup,
  });

  return {
    rawState,
    confirmedState: confirmed.confirmedState,
    pendingState: confirmed.pendingState,
    pendingCount: confirmed.pendingCount,
    atRiskEnterLine,
    intent: {
      alertId: input.alertIdFactory(),
      type: messageType,
      state: confirmed.confirmedState,
      uncertain: risk.uncertain,
      pMiss: risk.pMiss,
      message,
      backup,
      reason,
    },
    reason,
    markUncertainForObsAt,
  };
}
