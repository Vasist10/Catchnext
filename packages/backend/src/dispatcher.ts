import { addMinutesIso, type AlertRecord, type FogStore } from '@fog-mode/core';
import { emitEmfMetric } from './observability.js';

export interface NotificationPublisher {
  publish(alert: AlertRecord): Promise<{ channel: 'sns'; messageId?: string }>;
}

export interface DispatchSummary {
  claimed: number;
  sent: number;
  retried: number;
  failed: number;
}

const MAX_ATTEMPTS = 3;
const LEASE_MINUTES = 2;

export async function dispatchPendingAlerts(
  store: FogStore,
  publisher: NotificationPublisher,
  nowIso: string,
  limit = 25
): Promise<DispatchSummary> {
  const candidates = await store.listPendingAlerts(nowIso, limit);
  const summary: DispatchSummary = { claimed: 0, sent: 0, retried: 0, failed: 0 };

  for (const item of candidates) {
    const leaseUntilIso = addMinutesIso(nowIso, LEASE_MINUTES);
    const claimed = await store.claimAlertForSending(item.tripId, item.sortKey, nowIso, leaseUntilIso);
    if (!claimed) {
      continue;
    }
    summary.claimed += 1;

    try {
      const res = await publisher.publish(claimed);
      await store.completeAlertDelivery(claimed.tripId, claimed.sortKey, 'SENT', {
        nextAttemptAt: nowIso,
        lastError: null,
        channels: {
          ...claimed.channels,
          sns: { status: 'SENT', detail: res.messageId ?? 'published', at: nowIso },
        },
      });
      summary.sent += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const exhausted = claimed.attemptCount >= MAX_ATTEMPTS;
      const backoffMin = Math.min(30, 2 ** claimed.attemptCount);
      await store.completeAlertDelivery(
        claimed.tripId,
        claimed.sortKey,
        exhausted ? 'FAILED' : 'RETRY_WAIT',
        {
          nextAttemptAt: exhausted ? nowIso : addMinutesIso(nowIso, backoffMin),
          lastError: message,
          channels: {
            ...claimed.channels,
            sns: { status: 'FAILED', detail: message, at: nowIso },
          },
        }
      );
      if (exhausted) {
        summary.failed += 1;
      } else {
        summary.retried += 1;
      }
    }
  }

  emitEmfMetric('FogMode', [
    { name: 'AlertsClaimed', unit: 'Count', value: summary.claimed },
    { name: 'AlertsSent', unit: 'Count', value: summary.sent },
    { name: 'AlertsFailed', unit: 'Count', value: summary.failed },
  ]);

  return summary;
}
