import { buildAlertSortKey, diffMinutes, parseIsoToEpochMs } from './time.js';
import type {
  AlertRecord,
  ChannelResult,
  DeliveryStatus,
  ObservationRecord,
  TimetableItem,
  TripRecord,
} from './types.js';

export class ConditionalCheckFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConditionalCheckFailedError';
  }
}

export interface FogStore {
  getTrip(tripId: string): Promise<TripRecord | null>;
  putTrip(trip: TripRecord): Promise<void>;
  /**
   * Optimistic concurrency update of trip, optionally creating a PENDING alert/outbox item
   * atomically in the same transaction. Throws ConditionalCheckFailedError on version conflict
   * or duplicate alertId.
   */
  commitTripEvaluation(
    expectedVersion: number,
    updatedTrip: TripRecord,
    newAlert: AlertRecord | null
  ): Promise<void>;
  listDueTrips(nowIso: string, limit?: number): Promise<TripRecord[]>;
  putObservation(obs: ObservationRecord): Promise<void>;
  getLatestObservation(trainKey: string, upToIso?: string): Promise<ObservationRecord | null>;
  listObservations(trainKey: string, limit?: number): Promise<ObservationRecord[]>;
  listAlerts(tripId: string, limit?: number): Promise<AlertRecord[]>;
  listPendingAlerts(nowIso: string, limit?: number): Promise<AlertRecord[]>;
  claimAlertForSending(
    tripId: string,
    sortKey: string,
    nowIso: string,
    leaseUntilIso: string
  ): Promise<AlertRecord | null>;
  completeAlertDelivery(
    tripId: string,
    sortKey: string,
    status: DeliveryStatus,
    params: {
      nextAttemptAt: string;
      lastError: string | null;
      channels: AlertRecord['channels'];
    }
  ): Promise<void>;
  queryTimetable(stationDate: string, fromIso: string, toIso: string): Promise<TimetableItem[]>;
  putTimetableItems(items: TimetableItem[]): Promise<void>;
}

/**
 * In-memory transactional store matching DynamoDB semantics:
 * - Optimistic concurrency via trip.version
 * - Atomic trip update + PENDING alert/outbox creation
 * - Uniqueness check on alertId
 * - Conditional lease claim on outbox items
 */
export class InMemoryFogStore implements FogStore {
  private trips = new Map<string, TripRecord>();
  private observations = new Map<string, ObservationRecord[]>();
  private alerts = new Map<string, AlertRecord[]>();
  private alertIds = new Set<string>();
  private timetable = new Map<string, TimetableItem[]>();

  async getTrip(tripId: string): Promise<TripRecord | null> {
    const t = this.trips.get(tripId);
    return t ? structuredClone(t) : null;
  }

  async putTrip(trip: TripRecord): Promise<void> {
    this.trips.set(trip.tripId, structuredClone(trip));
  }

  async commitTripEvaluation(
    expectedVersion: number,
    updatedTrip: TripRecord,
    newAlert: AlertRecord | null
  ): Promise<void> {
    const current = this.trips.get(updatedTrip.tripId);
    if (!current || current.version !== expectedVersion) {
      throw new ConditionalCheckFailedError(
        `Version conflict for trip ${updatedTrip.tripId}: expected ${expectedVersion}, found ${current?.version ?? 'none'}`
      );
    }

    if (newAlert && this.alertIds.has(newAlert.alertId)) {
      throw new ConditionalCheckFailedError(`Duplicate alertId: ${newAlert.alertId}`);
    }

    const nextTrip: TripRecord = {
      ...structuredClone(updatedTrip),
      version: expectedVersion + 1,
    };

    // Atomic single-turn commit in JS event loop
    this.trips.set(nextTrip.tripId, nextTrip);
    if (newAlert) {
      this.alertIds.add(newAlert.alertId);
      const list = this.alerts.get(newAlert.tripId) ?? [];
      list.push(structuredClone(newAlert));
      list.sort((a, b) => (a.sortKey < b.sortKey ? 1 : a.sortKey > b.sortKey ? -1 : 0));
      this.alerts.set(newAlert.tripId, list);
    }
  }

  async listDueTrips(nowIso: string, limit = 100): Promise<TripRecord[]> {
    const nowMs = parseIsoToEpochMs(nowIso);
    const due: TripRecord[] = [];
    for (const trip of this.trips.values()) {
      if (trip.status === 'ACTIVE' && trip.mode === 'live' && parseIsoToEpochMs(trip.nextEvalAt) <= nowMs) {
        due.push(structuredClone(trip));
      }
    }
    due.sort((a, b) => diffMinutes(a.nextEvalAt, b.nextEvalAt));
    return due.slice(0, limit);
  }

  async putObservation(obs: ObservationRecord): Promise<void> {
    const list = this.observations.get(obs.trainKey) ?? [];
    const idx = list.findIndex((o) => o.observedAt === obs.observedAt);
    if (idx >= 0) {
      list[idx] = structuredClone(obs);
    } else {
      list.push(structuredClone(obs));
      list.sort((a, b) => parseIsoToEpochMs(a.observedAt) - parseIsoToEpochMs(b.observedAt));
    }
    this.observations.set(obs.trainKey, list);
  }

  async getLatestObservation(trainKey: string, upToIso?: string): Promise<ObservationRecord | null> {
    const list = this.observations.get(trainKey) ?? [];
    if (list.length === 0) return null;
    if (!upToIso) {
      return structuredClone(list[list.length - 1]!);
    }
    const upToMs = parseIsoToEpochMs(upToIso);
    let latest: ObservationRecord | null = null;
    for (const obs of list) {
      if (parseIsoToEpochMs(obs.observedAt) <= upToMs) {
        latest = obs;
      } else {
        break;
      }
    }
    return latest ? structuredClone(latest) : null;
  }

  async listObservations(trainKey: string, limit = 120): Promise<ObservationRecord[]> {
    const list = this.observations.get(trainKey) ?? [];
    return list.slice(-limit).map((o) => structuredClone(o));
  }

  async listAlerts(tripId: string, limit = 50): Promise<AlertRecord[]> {
    const list = this.alerts.get(tripId) ?? [];
    return list.slice(0, limit).map((a) => structuredClone(a));
  }

  async listPendingAlerts(nowIso: string, limit = 25): Promise<AlertRecord[]> {
    const nowMs = parseIsoToEpochMs(nowIso);
    const out: AlertRecord[] = [];
    for (const list of this.alerts.values()) {
      for (const alert of list) {
        const isEligibleStatus =
          alert.deliveryStatus === 'PENDING' ||
          alert.deliveryStatus === 'RETRY_WAIT' ||
          (alert.deliveryStatus === 'SENDING' &&
            alert.leaseUntil !== null &&
            parseIsoToEpochMs(alert.leaseUntil) <= nowMs);
        if (isEligibleStatus && parseIsoToEpochMs(alert.nextAttemptAt) <= nowMs) {
          out.push(structuredClone(alert));
        }
      }
    }
    out.sort((a, b) => parseIsoToEpochMs(a.nextAttemptAt) - parseIsoToEpochMs(b.nextAttemptAt));
    return out.slice(0, limit);
  }

  async claimAlertForSending(
    tripId: string,
    sortKey: string,
    nowIso: string,
    leaseUntilIso: string
  ): Promise<AlertRecord | null> {
    const list = this.alerts.get(tripId) ?? [];
    const alert = list.find((a) => a.sortKey === sortKey);
    if (!alert) return null;

    const nowMs = parseIsoToEpochMs(nowIso);
    const claimable =
      alert.deliveryStatus === 'PENDING' ||
      alert.deliveryStatus === 'RETRY_WAIT' ||
      (alert.deliveryStatus === 'SENDING' &&
        alert.leaseUntil !== null &&
        parseIsoToEpochMs(alert.leaseUntil) <= nowMs);

    if (!claimable) return null;

    alert.deliveryStatus = 'SENDING';
    alert.attemptCount += 1;
    alert.leaseUntil = leaseUntilIso;
    return structuredClone(alert);
  }

  async completeAlertDelivery(
    tripId: string,
    sortKey: string,
    status: DeliveryStatus,
    params: {
      nextAttemptAt: string;
      lastError: string | null;
      channels: AlertRecord['channels'];
    }
  ): Promise<void> {
    const list = this.alerts.get(tripId) ?? [];
    const alert = list.find((a) => a.sortKey === sortKey);
    if (!alert) return;
    alert.deliveryStatus = status;
    alert.leaseUntil = null;
    alert.nextAttemptAt = params.nextAttemptAt;
    alert.lastError = params.lastError;
    alert.channels = structuredClone(params.channels);
  }

  async queryTimetable(stationDate: string, fromIso: string, toIso: string): Promise<TimetableItem[]> {
    const list = this.timetable.get(stationDate) ?? [];
    const fromMs = parseIsoToEpochMs(fromIso);
    const toMs = parseIsoToEpochMs(toIso);
    return list
      .filter((item) => {
        const ms = parseIsoToEpochMs(item.schedDep);
        return ms >= fromMs && ms <= toMs;
      })
      .sort((a, b) => parseIsoToEpochMs(a.schedDep) - parseIsoToEpochMs(b.schedDep))
      .map((item) => structuredClone(item));
  }

  async putTimetableItems(items: TimetableItem[]): Promise<void> {
    for (const item of items) {
      const list = this.timetable.get(item.stationDate) ?? [];
      const idx = list.findIndex((x) => x.schedDep === item.schedDep && x.trainNo === item.trainNo);
      if (idx >= 0) {
        list[idx] = structuredClone(item);
      } else {
        list.push(structuredClone(item));
      }
      list.sort((a, b) => parseIsoToEpochMs(a.schedDep) - parseIsoToEpochMs(b.schedDep));
      this.timetable.set(item.stationDate, list);
    }
  }
}

export function createOutboxAlertRecord(params: {
  tripId: string;
  seq: number;
  alertId: string;
  type: AlertRecord['type'];
  state: AlertRecord['state'];
  uncertain: boolean;
  pMiss: number;
  message: string;
  backup: AlertRecord['backup'];
  createdAtIso: string;
  nextAttemptAtIso?: string;
  ttlSeconds?: number;
}): AlertRecord {
  const inApp: ChannelResult = { status: 'SENT', at: params.createdAtIso };
  const ttl = params.ttlSeconds ?? Math.floor(parseIsoToEpochMs(params.createdAtIso) / 1000) + 48 * 3600;
  return {
    tripId: params.tripId,
    sortKey: buildAlertSortKey(params.createdAtIso, params.seq),
    alertId: params.alertId,
    seq: params.seq,
    type: params.type,
    state: params.state,
    uncertain: params.uncertain,
    pMiss: params.pMiss,
    message: params.message,
    backup: params.backup,
    deliveryStatus: 'PENDING',
    attemptCount: 0,
    nextAttemptAt: params.nextAttemptAtIso ?? params.createdAtIso,
    leaseUntil: null,
    channels: { inApp },
    createdAt: params.createdAtIso,
    lastError: null,
    ttl,
  };
}
