export type PresetId = 'solo' | 'standard' | 'family';
export type AlertState = 'OK' | 'WATCH' | 'AT_RISK' | 'LIKELY_MISSED';
export type ConfidenceLevel = 'HIGH' | 'MEDIUM' | 'LOW';

export interface CorridorStation {
  code: string;
  name: string;
  walkAddOnMin: number;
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
  scheduleType?: string;
  platformNumbersIllustrative?: boolean;
  label: string;
  corridor: string;
  stations: CorridorStation[];
  sampleDate: string;
  sampleTrips: SampleTrip[];
}

export interface HealthResponse {
  ok: boolean;
  service: string;
  timestamp: string;
  syntheticData: boolean;
  scheduleType?: string;
  liveFeedConfigured?: boolean;
  scenariosLoaded: number;
}

export interface ScenarioSummary {
  id: string;
  title: string;
  description: string;
  demonstrates: string;
  expectedAlerts: string[];
  virtualStart: string;
  virtualEnd: string;
}

export interface BackupOption {
  trainNo: string;
  name?: string;
  dep: string;
  schedDep: string;
  platform: string;
  pCatch: number;
  waitMin: number;
}

export interface EvaluationResponse {
  tripId: string;
  evaluatedAt: string;
  state: AlertState;
  uncertain: boolean;
  pMiss: number;
  pCatch: number;
  confidence: ConfidenceLevel;
  mode: 'replay' | 'live';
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
}

export interface TripResponse {
  tripId: string;
  status: 'ACTIVE' | 'STOPPED' | 'COMPLETED';
  version: number;
  mode: 'replay' | 'live';
  scenarioId?: string;
  replaySpeed?: number;
  replayCompleted?: boolean;
  preset: PresetId;
  leg1: {
    trainNo: string;
    date: string;
    transferStation: string;
    schedArr: string;
  };
  leg2: {
    trainNo: string;
    schedDep: string;
    destination: string;
  };
  hasEmail: boolean;
  alertState: AlertState;
  evaluation: EvaluationResponse | null;
}

export interface AlertItem {
  tripId: string;
  sortKey: string;
  alertId: string;
  type: 'AT_RISK' | 'LIKELY_MISSED' | 'UNCERTAIN' | 'RECOVERED';
  state: AlertState;
  uncertain: boolean;
  pMiss: number;
  message: string;
  backup: BackupOption | null;
  deliveryStatus: string;
  attemptCount: number;
  createdAt: string;
}

export interface HistoryPoint {
  t: string;
  delayMin: number;
  pMiss: number;
  state: AlertState;
  uncertain: boolean;
}

export interface TimelineResponse {
  tripId: string;
  mode: 'replay' | 'live';
  history: HistoryPoint[];
}

export const PRESET_OPTIONS: Array<{
  id: PresetId;
  label: string;
  subtitle: string;
  minutes: number;
}> = [
  { id: 'solo', label: 'Solo, light bag', subtitle: '8 min · ±2.5 min', minutes: 8 },
  { id: 'standard', label: 'Standard', subtitle: '12 min · ±3.5 min', minutes: 12 },
  { id: 'family', label: 'Family or heavy luggage', subtitle: '20 min · ±5.0 min', minutes: 20 },
];

export function formatPlainRisk(pMiss: number): string {
  const outOf10 = Math.round(pMiss * 10);
  if (outOf10 <= 0) return 'less than 1 in 10 chance you miss it';
  if (outOf10 >= 10) return 'nearly certain you miss it';
  return `about ${outOf10} in 10 chance you miss it`;
}

export function formatTimeShort(iso: string): string {
  const match = iso.match(/T(\d{2}:\d{2})/);
  return match ? match[1]! : iso;
}

export function stateDisplayLabel(state: AlertState): string {
  return state.replace('_', ' ');
}
