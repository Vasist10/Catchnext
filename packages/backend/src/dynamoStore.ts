import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  BatchWriteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  ConditionalCheckFailedError,
  type AlertRecord,
  type DeliveryStatus,
  type FogStore,
  type ObservationRecord,
  type TimetableItem,
  type TripRecord,
} from '@fog-mode/core';

export interface DynamoStoreConfig {
  tripsTable: string;
  observationsTable: string;
  alertsTable: string;
  timetableTable: string;
  client?: DynamoDBDocumentClient;
}

function isConditionalFailure(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: string }).name;
  return name === 'ConditionalCheckFailedException' || name === 'TransactionCanceledException';
}

/**
 * Production DynamoDB implementation using key lookups, partition queries,
 * top-level GSI keys (due-index and delivery-index), and TransactWriteItems
 * for atomic trip-state + outbox alert creation. Zero table scans.
 */
export class DynamoFogStore implements FogStore {
  private readonly doc: DynamoDBDocumentClient;
  private readonly tripsTable: string;
  private readonly observationsTable: string;
  private readonly alertsTable: string;
  private readonly timetableTable: string;

  constructor(cfg: DynamoStoreConfig) {
    this.doc = cfg.client ?? DynamoDBDocumentClient.from(new DynamoDBClient({}), {
      marshallOptions: { removeUndefinedValues: true },
    });
    this.tripsTable = cfg.tripsTable;
    this.observationsTable = cfg.observationsTable;
    this.alertsTable = cfg.alertsTable;
    this.timetableTable = cfg.timetableTable;
  }

  async getTrip(tripId: string): Promise<TripRecord | null> {
    const res = await this.doc.send(
      new GetCommand({
        TableName: this.tripsTable,
        Key: { tripId },
      })
    );
    return (res.Item as TripRecord | undefined) ?? null;
  }

  async putTrip(trip: TripRecord): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.tripsTable,
        Item: trip,
      })
    );
  }

  async commitTripEvaluation(
    expectedVersion: number,
    updatedTrip: TripRecord,
    newAlert: AlertRecord | null
  ): Promise<void> {
    const nextTrip: TripRecord = {
      ...updatedTrip,
      version: expectedVersion + 1,
    };

    const transactItems: Array<Record<string, unknown>> = [
      {
        Put: {
          TableName: this.tripsTable,
          Item: nextTrip,
          ConditionExpression: '#v = :expected',
          ExpressionAttributeNames: { '#v': 'version' },
          ExpressionAttributeValues: { ':expected': expectedVersion },
        },
      },
    ];

    if (newAlert) {
      transactItems.push({
        Put: {
          TableName: this.alertsTable,
          Item: newAlert,
          ConditionExpression: 'attribute_not_exists(tripId) AND attribute_not_exists(sortKey)',
        },
      });
    }

    try {
      await this.doc.send(
        new TransactWriteCommand({
          TransactItems: transactItems as never,
        })
      );
    } catch (err) {
      if (isConditionalFailure(err)) {
        throw new ConditionalCheckFailedError(
          `Transaction conflicted for trip ${updatedTrip.tripId} at version ${expectedVersion}`
        );
      }
      throw err;
    }
  }

  async listDueTrips(nowIso: string, limit = 100): Promise<TripRecord[]> {
    const res = await this.doc.send(
      new QueryCommand({
        TableName: this.tripsTable,
        IndexName: 'due-index',
        KeyConditionExpression: '#status = :active AND nextEvalAt <= :now',
        FilterExpression: '#mode = :live',
        ExpressionAttributeNames: { '#status': 'status', '#mode': 'mode' },
        ExpressionAttributeValues: {
          ':active': 'ACTIVE',
          ':now': nowIso,
          ':live': 'live',
        },
        Limit: limit,
      })
    );
    return (res.Items as TripRecord[] | undefined) ?? [];
  }

  async putObservation(obs: ObservationRecord): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.observationsTable,
        Item: obs,
      })
    );
  }

  async getLatestObservation(trainKey: string, upToIso?: string): Promise<ObservationRecord | null> {
    const res = await this.doc.send(
      new QueryCommand({
        TableName: this.observationsTable,
        KeyConditionExpression: upToIso
          ? 'trainKey = :tk AND observedAt <= :upTo'
          : 'trainKey = :tk',
        ExpressionAttributeValues: upToIso
          ? { ':tk': trainKey, ':upTo': upToIso }
          : { ':tk': trainKey },
        ScanIndexForward: false,
        Limit: 1,
      })
    );
    return (res.Items?.[0] as ObservationRecord | undefined) ?? null;
  }

  async listObservations(trainKey: string, limit = 120): Promise<ObservationRecord[]> {
    const res = await this.doc.send(
      new QueryCommand({
        TableName: this.observationsTable,
        KeyConditionExpression: 'trainKey = :tk',
        ExpressionAttributeValues: { ':tk': trainKey },
        ScanIndexForward: false,
        Limit: limit,
      })
    );
    const items = (res.Items as ObservationRecord[] | undefined) ?? [];
    return items.reverse();
  }

  async listAlerts(tripId: string, limit = 50): Promise<AlertRecord[]> {
    const res = await this.doc.send(
      new QueryCommand({
        TableName: this.alertsTable,
        KeyConditionExpression: 'tripId = :tripId',
        ExpressionAttributeValues: { ':tripId': tripId },
        ScanIndexForward: false,
        Limit: limit,
      })
    );
    return (res.Items as AlertRecord[] | undefined) ?? [];
  }

  async listPendingAlerts(nowIso: string, limit = 25): Promise<AlertRecord[]> {
    const statuses: DeliveryStatus[] = ['PENDING', 'RETRY_WAIT'];
    const collected: AlertRecord[] = [];
    for (const st of statuses) {
      const res = await this.doc.send(
        new QueryCommand({
          TableName: this.alertsTable,
          IndexName: 'delivery-index',
          KeyConditionExpression: 'deliveryStatus = :ds AND nextAttemptAt <= :now',
          ExpressionAttributeValues: { ':ds': st, ':now': nowIso },
          Limit: limit,
        })
      );
      if (res.Items) {
        collected.push(...(res.Items as AlertRecord[]));
      }
    }
    collected.sort((a, b) => (a.nextAttemptAt < b.nextAttemptAt ? -1 : 1));
    return collected.slice(0, limit);
  }

  async claimAlertForSending(
    tripId: string,
    sortKey: string,
    nowIso: string,
    leaseUntilIso: string
  ): Promise<AlertRecord | null> {
    try {
      const res = await this.doc.send(
        new UpdateCommand({
          TableName: this.alertsTable,
          Key: { tripId, sortKey },
          UpdateExpression:
            'SET deliveryStatus = :sending, attemptCount = if_not_exists(attemptCount, :zero) + :one, leaseUntil = :lease',
          ConditionExpression:
            'deliveryStatus IN (:pending, :retry) OR (deliveryStatus = :sending AND leaseUntil <= :now)',
          ExpressionAttributeValues: {
            ':sending': 'SENDING',
            ':pending': 'PENDING',
            ':retry': 'RETRY_WAIT',
            ':zero': 0,
            ':one': 1,
            ':lease': leaseUntilIso,
            ':now': nowIso,
          },
          ReturnValues: 'ALL_NEW',
        })
      );
      return (res.Attributes as AlertRecord | undefined) ?? null;
    } catch (err) {
      if (isConditionalFailure(err)) {
        return null;
      }
      throw err;
    }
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
    await this.doc.send(
      new UpdateCommand({
        TableName: this.alertsTable,
        Key: { tripId, sortKey },
        UpdateExpression:
          'SET deliveryStatus = :status, leaseUntil = :nullVal, nextAttemptAt = :nextAttempt, lastError = :lastErr, channels = :channels',
        ExpressionAttributeValues: {
          ':status': status,
          ':nullVal': null,
          ':nextAttempt': params.nextAttemptAt,
          ':lastErr': params.lastError,
          ':channels': params.channels,
        },
      })
    );
  }

  async queryTimetable(stationDate: string, fromIso: string, toIso: string): Promise<TimetableItem[]> {
    const res = await this.doc.send(
      new QueryCommand({
        TableName: this.timetableTable,
        KeyConditionExpression: 'stationDate = :sd AND schedDep BETWEEN :from AND :to',
        ExpressionAttributeValues: {
          ':sd': stationDate,
          ':from': fromIso,
          ':to': toIso,
        },
        ScanIndexForward: true,
      })
    );
    return (res.Items as TimetableItem[] | undefined) ?? [];
  }

  async putTimetableItems(items: TimetableItem[]): Promise<void> {
    const chunkSize = 25;
    for (let i = 0; i < items.length; i += chunkSize) {
      const chunk = items.slice(i, i + chunkSize);
      await this.doc.send(
        new BatchWriteCommand({
          RequestItems: {
            [this.timetableTable]: chunk.map((item) => ({
              PutRequest: { Item: item },
            })),
          },
        })
      );
    }
  }
}

export function createDynamoStoreFromEnv(): DynamoFogStore {
  return new DynamoFogStore({
    tripsTable: process.env.TRIPS_TABLE ?? 'FogTrips',
    observationsTable: process.env.OBSERVATIONS_TABLE ?? 'FogObservations',
    alertsTable: process.env.ALERTS_TABLE ?? 'FogAlerts',
    timetableTable: process.env.TIMETABLE_TABLE ?? 'FogTimetable',
  });
}
