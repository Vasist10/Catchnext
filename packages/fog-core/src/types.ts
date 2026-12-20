import type { PresetId } from './config.js';

export type AlertState = 'OK' | 'WATCH' | 'AT_RISK' | 'LIKELY_MISSED';
export type AlertMessageType = 'AT_RISK' | 'LIKELY_MISSED' | 'UNCERTAIN' | 'RECOVERED';
export type ConfidenceLevel = 'HIGH' | 'MEDIUM' | 'LOW';
export type TripStatus = 'ACTIVE' | 'STOPPED' | 'COMPLETED';
export type TripMode = 'replay' | 'live';
export type DeliveryStatus = 'PENDING' | 'SENDING' | 'SENT' | 'RETRY_WAIT' | 'FAILED';

export const STATE_RANK: Record<AlertState, number> = {
  OK: 0,
  WATCH: 1,
  AT_RISK: 2,
  LIKELY_MISSED: 3,
};

export interface Leg1Info {
  trainNo: string;
  date: string;
  transferStation: string;
  schedArr: string; // ISO 8601 with +05:30
}

export interface Leg2Info {
  trainNo: string;
  schedDep: string; // ISO 8601 with +05:30
  destination: string;
}

export interface TripContact {
  email?: string;
}

export interface EvalHistoryPoint {
  t: string;
  delayMin: number;
  pMiss: number;
  state: AlertState;
  uncertain: boolean;
}

export interface BackupOption {
  trainNo: string;
  name?: string;
  dep: string; // HH:MM
  schedDep: string; // ISO
  platform: string;
  pCatch: number;
  waitMin: number;
}

export interface ArrivalEstimate {
  predictedDelayMin: number;
  predictedArrIso: string;
  reportedDelayMin: number;
  lastStation: string | null;
  remainingScheduledMin: number | null;
  method: 'route_aware' | 'persistence_fallback';
  note: string;
}

export interface RiskResult {
  pMiss: number;
  pCatch: number;
  muSlackMin: number;
  scheduledSlackMin: number;
  stalenessAdjustmentMin: number;
  sigmaMin: number;
  sigmaDataMin: number;
  components: {
    sigma0Min: number;
    horizonMin: number;
    dataAgeMin: number;
    transferMin: number;
    leg2Min: number;
  };
  confidence: ConfidenceLevel;
  uncertain: boolean;
  dataAgeMin: number;
  minutesToArrival: number;
  transferMin: number;
  leg2DelayMin: number;
}

export interface AlertIntent {
  alertId: string;
  type: AlertMessageType;
  state: AlertState;
  uncertain: boolean;
  pMiss: number;
  message: string;
  backup: BackupOption | null;
  reason: string;
}

export interface EvaluationResponse {
  tripId: string;
  evaluatedAt: string;
  state: AlertState;
  uncertain: boolean;
  pMiss: number;
  pCatch: number;
  confidence: ConfidenceLevel;
  mode: TripMode;
  scenarioId?: string;
  modelEstimateNote: string;
  inputs: {
    delayMin: number;
    reportedDelayMin: number;
    dataAgeMin: number;
    minutesToArrival: number;
    preset: PresetId;
    transferMin: number;
    lastStation: string | null;
    arrivalMethod: 'route_aware' | 'persistence_fallback';
  };
  slack: {
    scheduledMin: number;
    expectedMin: number;
    stalenessAdjustmentMin: number;
    sigmaMin: number;
    sigmaDataMin: number;
    sigmaComponents: {
      baseMin: number;
      horizonMin: number;
      dataAgeMin: number;
      transferMin: number;
      leg2Min: number;
    };
  };
  nextService: BackupOption | null;
  backups: BackupOption[];
  explanation: string;
  decisionReason: string;
  alert: AlertIntent | null;
}

export interface TripRecord {
  tripId: string;
  status: TripStatus;
  version: number;
  nextEvalAt: string;
  mode: TripMode;
  scenarioId?: string;
  replayStartedAt?: string;
  replaySpeed?: number;
  replayCursorTime?: string;
  replayLastEventIndex?: number;
  replayCompleted?: boolean;
  leg1: Leg1Info;
  leg2: Leg2Info;
  preset: PresetId;
  stationWalkAddOnMin?: number;
  contact?: TripContact;
  alertState: AlertState;
  pendingState: AlertState | null;
  pendingCount: number;
  alertSeq: number;
  hasAlerted: boolean;
  lastAlertAt: string | null;
  lastAlertRisk: number | null;
  lastAlertBackupKey: string | null;
  /** Tracks whether an UNCERTAIN alert was already sent for the current silence episode. */
  uncertainAlertedForObsAt: string | null;
  lastEval: EvaluationResponse | null;
  evalHistory: EvalHistoryPoint[];
  createdAt: string;
  updatedAt: string;
  expiresAt: number; // epoch seconds
}

export interface ObservationRecord {
  trainKey: string;
  observedAt: string; // ISO 8601 +05:30
  delayMin: number;
  lastStation?: string;
  source: 'replay' | 'live';
  ttl: number; // epoch seconds
}

export interface TimetableItem {
  stationDate: string; // <stationCode>#<YYYY-MM-DD>
  schedDep: string; // ISO 8601 +05:30
  trainNo: string;
  name?: string;
  platform: string;
  stopsAfter: string[];
}

export interface ChannelResult {
  status: 'SENT' | 'SKIPPED' | 'FAILED';
  detail?: string;
  at: string;
}

export interface AlertRecord {
  tripId: string;
  sortKey: string; // <ts>#<seq>
  alertId: string;
  seq: number;
  type: AlertMessageType;
  state: AlertState;
  uncertain: boolean;
  pMiss: number;
  message: string;
  backup: BackupOption | null;
  deliveryStatus: DeliveryStatus;
  attemptCount: number;
  nextAttemptAt: string;
  leaseUntil: string | null;
  channels: {
    inApp: ChannelResult;
    sns?: ChannelResult;
    email?: ChannelResult;
    telegram?: ChannelResult;
  };
  createdAt: string;
  lastError: string | null;
  ttl: number; // epoch seconds
}

export interface ScenarioReport {
  t: string; // ISO 8601 +05:30
  delayMin: number;
  lastStation?: string;
}

export interface ScenarioDefinition {
  id: string;
  title: string;
  description: string;
  expectedAlerts: AlertMessageType[];
  demonstrates: string;
  virtualStart: string;
  virtualEnd: string;
  evalStepMin: number;
  reports: ScenarioReport[];
}

export interface CorridorStation {
  code: string;
  name: string;
  walkAddOnMin: number;
}

export interface CorridorSegment {
  from: string;
  to: string;
  scheduledMin: number;
}

export interface SampleTrip {
  label: string;
  leg1: {
    trainNo: string;
    name: string;
    date: string;
    origin: string;
    transferStation: string;
    schedArr: string;
  };
  leg2: {
    trainNo: string;
    name: string;
    schedDep: string;
    destination: string;
    platform: string;
  };
}

export interface CorridorData {
  synthetic: boolean;
  label: string;
  timezoneOffset: string;
  corridor: string;
  stations: CorridorStation[];
  segments: CorridorSegment[];
  sampleDate: string;
  sampleTrips: SampleTrip[];
}
