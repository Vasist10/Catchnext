import { POLICY_CONFIG, RISK_CONFIG, type PresetId } from './config.js';
import { roundTo } from './math.js';
import { calculateRisk } from './risk.js';
import { diffMinutes, formatTimeHHMM } from './time.js';
import type { BackupOption, ObservationRecord, TimetableItem } from './types.js';

export interface RankBackupsInput {
  /** Leg 1 scheduled arrival ISO timestamp. */
  leg1SchedArrIso: string;
  /** Leg 1 estimated delay (d̂) at transfer station, in minutes. */
  estimatedDelayMin: number;
  /** Leg 1 data age (a) in minutes. */
  dataAgeMin: number;
  /** Current evaluation timestamp ISO. */
  nowIso: string;
  /** Leg 2 original train number (excluded from backups). */
  originalLeg2TrainNo: string;
  /** Leg 2 original scheduled departure ISO timestamp (used to compute waitMin). */
  originalLeg2SchedDepIso: string;
  /** Traveller destination station code. */
  destination: string;
  /** Traveller transfer preset. */
  preset: PresetId;
  /** Optional station walking add-on (minutes). */
  stationWalkAddOnMin?: number;
  /** Candidate timetable departures from transfer station on the trip date. */
  candidates: TimetableItem[];
  /** Optional latest observations for candidate backup trains keyed by trainNo. */
  candidateObservations?: Record<string, ObservationRecord | undefined>;
}

export interface RankBackupsResult {
  nextService: BackupOption | null;
  backups: BackupOption[];
}

/**
 * Ranks later departures using the same closed-form risk model.
 * 1. Window: predicted arrival (A + d̂) to +3 hours.
 * 2. Filter: stopsAfter contains destination, exclude original leg 2 train.
 * 3. Score: use candidate's latest delay if known; otherwise e = 0, σ_2 = 3 min.
 * 4. Pick earliest candidate with P(catch) >= 0.80, else highest P(catch).
 * 5. Return up to 3 backups in departure order.
 */
export function rankBackups(input: RankBackupsInput): RankBackupsResult {
  const minutesToArrival = Math.max(0, diffMinutes(input.leg1SchedArrIso, input.nowIso));
  const predictedArrMinFromLeg1Sched = input.estimatedDelayMin;

  const eligible = input.candidates
    .filter((item) => item.trainNo !== input.originalLeg2TrainNo)
    .filter((item) => item.stopsAfter.includes(input.destination))
    .filter((item) => {
      const minsAfterSchedArr = diffMinutes(item.schedDep, input.leg1SchedArrIso);
      const minsAfterPredictedArr = minsAfterSchedArr - predictedArrMinFromLeg1Sched;
      return minsAfterPredictedArr >= 0 && minsAfterPredictedArr <= POLICY_CONFIG.backupWindowMin;
    })
    .sort((a, b) => diffMinutes(a.schedDep, b.schedDep));

  if (eligible.length === 0) {
    return { nextService: null, backups: [] };
  }

  const scored: BackupOption[] = eligible.map((item) => {
    const obs = input.candidateObservations?.[item.trainNo];
    const hasObs = obs !== undefined;
    const candidateDelayMin = hasObs ? Math.max(0, obs.delayMin) : 0;
    const scheduledWindowMin = diffMinutes(item.schedDep, input.leg1SchedArrIso);
    const waitMin = Math.round(diffMinutes(item.schedDep, input.originalLeg2SchedDepIso));

    const risk = calculateRisk({
      scheduledWindowMin,
      estimatedDelayMin: input.estimatedDelayMin,
      leg2DelayMin: candidateDelayMin,
      dataAgeMin: input.dataAgeMin,
      minutesToArrival,
      preset: input.preset,
      stationWalkAddOnMin: input.stationWalkAddOnMin,
      sigma2Override: hasObs ? RISK_CONFIG.sigma2 : RISK_CONFIG.sigma2UnknownBackup,
    });

    return {
      trainNo: item.trainNo,
      name: item.name,
      dep: formatTimeHHMM(item.schedDep),
      schedDep: item.schedDep,
      platform: item.platform,
      pCatch: roundTo(risk.pCatch, 2),
      waitMin,
    };
  });

  const qualifying = scored.find((option) => option.pCatch >= POLICY_CONFIG.backupMinPCatch);
  const best =
    qualifying ??
    scored.reduce((maxOpt, opt) => (opt.pCatch > maxOpt.pCatch ? opt : maxOpt), scored[0]!);

  // Return up to 3 backups in departure order, ensuring the recommended one is included.
  const topSlice = scored.slice(0, POLICY_CONFIG.maxBackups);
  if (!topSlice.some((item) => item.trainNo === best.trainNo && item.schedDep === best.schedDep)) {
    const withBest = [...topSlice.slice(0, POLICY_CONFIG.maxBackups - 1), best].sort((a, b) =>
      diffMinutes(a.schedDep, b.schedDep)
    );
    return { nextService: best, backups: withBest };
  }

  return { nextService: best, backups: topSlice };
}
