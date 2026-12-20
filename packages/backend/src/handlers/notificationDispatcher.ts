import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import { epochMsToIstIso, type AlertRecord } from '@fog-mode/core';
import { dispatchPendingAlerts, type NotificationPublisher } from '../dispatcher.js';
import { createDynamoStoreFromEnv } from '../dynamoStore.js';

const store = createDynamoStoreFromEnv();
const sns = new SNSClient({});
const TOPIC_ARN = process.env.ALERT_TOPIC_ARN ?? '';

const snsPublisher: NotificationPublisher = {
  async publish(alert: AlertRecord) {
    if (!TOPIC_ARN) {
      throw new Error('ALERT_TOPIC_ARN is not configured');
    }
    const res = await sns.send(
      new PublishCommand({
        TopicArn: TOPIC_ARN,
        Subject: `Fog Mode: ${alert.type.replace('_', ' ')}`,
        Message: JSON.stringify({
          alertId: alert.alertId,
          tripId: alert.tripId,
          type: alert.type,
          state: alert.state,
          uncertain: alert.uncertain,
          pMiss: alert.pMiss,
          message: alert.message,
          backup: alert.backup,
          createdAt: alert.createdAt,
        }),
        MessageAttributes: {
          tripId: { DataType: 'String', StringValue: alert.tripId },
          alertId: { DataType: 'String', StringValue: alert.alertId },
          alertType: { DataType: 'String', StringValue: alert.type },
        },
      })
    );
    return { channel: 'sns', messageId: res.MessageId };
  },
};

export async function handler() {
  const nowIso = epochMsToIstIso(Date.now());
  return dispatchPendingAlerts(store, snsPublisher, nowIso, 25);
}
