import { formatTimeHHMM } from './time.js';
import type { AlertMessageType, BackupOption } from './types.js';

export interface ExplanationInput {
  trainNo: string;
  delayMin: number;
  scheduledSlackMin: number;
  stalenessAdjustmentMin: number;
  expectedSlackMin: number;
  sigmaMin: number;
  dataAgeMin: number;
  uncertain: boolean;
  arrivalFallbackNote?: string;
}

export function buildExplanation(input: ExplanationInput): string {
  const delayRounded = Math.round(input.delayMin);
  const schedSlack = Math.round(input.scheduledSlackMin);
  const expectedRounded = Math.round(input.expectedSlackMin);
  const sigmaRounded = Math.round(input.sigmaMin);
  const ageRounded = Math.round(input.dataAgeMin);

  const stalePart =
    input.stalenessAdjustmentMin >= 0.5
      ? `, less a ${input.stalenessAdjustmentMin.toFixed(1)} min allowance for ${ageRounded} min old data`
      : ', less a small allowance for data age';

  const uncertainPart = input.uncertain
    ? ` Updates have paused (${ageRounded} min without a report), so uncertainty is widened.`
    : '';

  const fallbackPart = input.arrivalFallbackNote ? ` ${input.arrivalFallbackNote}` : '';

  return (
    `Train ${input.trainNo} is ${delayRounded} min late. ` +
    `${schedSlack} min of slack minus the ${delayRounded} min delay${stalePart}, ` +
    `leaves about ${expectedRounded} min, with about ${sigmaRounded} min of uncertainty.` +
    uncertainPart +
    fallbackPart
  ).trim();
}

export interface AlertMessageInput {
  type: AlertMessageType;
  leg1TrainNo: string;
  leg2SchedDepIso: string;
  transferStationName: string;
  delayMin: number;
  dataAgeMin: number;
  pMiss: number;
  backup: BackupOption | null;
}

function formatBackupLine(backup: BackupOption | null, prefix: string): string {
  if (!backup) {
    return `${prefix}: no later train to your destination in the next 3 hours.`;
  }
  const catchPct = Math.round(backup.pCatch * 100);
  return `${prefix}: ${backup.dep}, platform ${backup.platform}, about ${catchPct}% catchable.`;
}

export function buildAlertMessage(input: AlertMessageInput): string {
  const dep = formatTimeHHMM(input.leg2SchedDepIso);
  const missPct = Math.round(input.pMiss * 100);
  const delay = Math.round(input.delayMin);
  const age = Math.round(input.dataAgeMin);

  switch (input.type) {
    case 'AT_RISK':
      return (
        `Train ${input.leg1TrainNo} is ${delay} min late. ` +
        `Your ${dep} connection at ${input.transferStationName} is about ${missPct}% likely to be missed. ` +
        formatBackupLine(input.backup, 'Best backup')
      );
    case 'LIKELY_MISSED':
      return input.backup
        ? `Your ${dep} connection is very likely missed (${missPct}%). Take the ${input.backup.dep} from platform ${input.backup.platform}.`
        : `Your ${dep} connection is very likely missed (${missPct}%). No later train to your destination was found in the next 3 hours.`;
    case 'UNCERTAIN':
      return (
        `No update from train ${input.leg1TrainNo} for ${age} min. ` +
        `It was last ${delay} min late, so your connection is about ${missPct}% at risk and getting less certain. ` +
        (input.backup
          ? `Backup: ${input.backup.dep}, platform ${input.backup.platform}.`
          : `No later train to your destination in the next 3 hours.`)
      );
    case 'RECOVERED':
      return (
        `Train ${input.leg1TrainNo} has caught up. ` +
        `Your ${dep} connection is now about ${missPct}% at risk. No action needed.`
      );
  }
}
