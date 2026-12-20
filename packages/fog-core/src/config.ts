export type PresetId = 'solo' | 'standard' | 'family';

export interface PresetConfig {
  id: PresetId;
  label: string;
  description: string;
  transferMin: number;
  sigmaT: number;
}

/**
 * Risk model parameters.
 * NOTE: These defaults are starting assumptions, not fitted/calibrated values.
 * They live in one config object so they can be tuned cleanly.
 */
export const RISK_CONFIG = {
  /** Base error of any delay report (minutes). */
  sigma0: 3,
  /** Uncertainty added per minute of horizon until scheduled arrival. */
  alpha: 0.08,
  /** Uncertainty added per minute of data age (staleness). */
  beta: 0.5,
  /** Assumed delay growth per silent minute (fog delays tend to compound). */
  gamma: 0.2,
  /** Default error on leg 2's own delay when no observation exists (minutes). */
  sigma2: 1,
  /** Widened error on backup candidate delay when no observation exists (minutes). */
  sigma2UnknownBackup: 3,
  /** Maximum station walk add-on (minutes). */
  maxStationAddOnMin: 6,
  /** Confidence thresholds based on sigma_data (minutes). */
  confidenceHighMax: 5,
  confidenceMediumMax: 10,
  /** Data age above this sets the UNCERTAIN flag (minutes). */
  staleThresholdMin: 10,
} as const;

export const TRANSFER_PRESETS: Record<PresetId, PresetConfig> = {
  solo: {
    id: 'solo',
    label: 'Solo, light bag',
    description: 'One fit traveller, light luggage',
    transferMin: 8,
    sigmaT: 2.5,
  },
  standard: {
    id: 'standard',
    label: 'Standard',
    description: 'Default platform-change allowance',
    transferMin: 12,
    sigmaT: 3.5,
  },
  family: {
    id: 'family',
    label: 'Family or heavy luggage',
    description: 'Children, heavy luggage, reduced mobility',
    transferMin: 20,
    sigmaT: 5.0,
  },
};

export const POLICY_CONFIG = {
  /** Base probability thresholds to ENTER a state. */
  watchEnter: 0.25,
  atRiskEnter: 0.50,
  atRiskEnterFarBackup: 0.35,
  likelyMissedEnter: 0.90,
  /** Hysteresis margin subtracted to EXIT a state. */
  exitMargin: 0.10,
  /** Consecutive evaluations required to escalate into a higher state. */
  confirmReadings: 2,
  /** Backup wait (minutes after original leg 2 departure) considered "far away". */
  farBackupWaitMin: 45,
  /** Minimum P(miss) for an UNCERTAIN silence alert to fire. */
  uncertainMinPMiss: 0.25,
  /** Delta P(miss) above last alert that justifies a re-alert. */
  reAlertRiskDelta: 0.20,
  /** Minimum minutes between alerts for one trip (except escalation to LIKELY_MISSED). */
  cooldownMin: 5,
  /** Backup search window after predicted arrival (minutes). */
  backupWindowMin: 180,
  /** Preferred minimum P(catch) for recommended backup. */
  backupMinPCatch: 0.80,
  /** Maximum number of backup options returned. */
  maxBackups: 3,
  /** Maximum points retained in trip evalHistory / timeline. */
  maxHistoryPoints: 120,
} as const;

export const ARRIVAL_CONFIG = {
  /** Assumed recovery fraction per 60 minutes of remaining scheduled runtime (0 = pure persistence). */
  recoveryFractionPerHour: 0,
} as const;
