import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { epochMsToIstIso } from '@fog-mode/core';
import { createDynamoStoreFromEnv } from '../dynamoStore.js';
import { runReplayStep } from '../runner.js';

const store = createDynamoStoreFromEnv();
const lambdaClient = new LambdaClient({});
const SELF_FUNCTION_NAME = process.env.AWS_LAMBDA_FUNCTION_NAME ?? '';

export interface ReplayEvent {
  tripId: string;
}

/**
 * Asynchronous replay runner Lambda.
 * Processes a bounded batch of replay ticks, checkpoints to DynamoDB after every tick,
 * and re-invokes itself asynchronously after a short pause if the scenario is still running.
 * Independent of browser polling.
 */
export async function handler(event: ReplayEvent): Promise<{ tripId: string; completed: boolean }> {
  const tripId = event.tripId;
  if (!tripId) {
    throw new Error('replayRunner requires event.tripId');
  }

  const maxWallMs = 50_000;
  const startedWallMs = Date.now();
  let completed = false;
  let stopped = false;

  while (Date.now() - startedWallMs < maxWallMs) {
    const res = await runReplayStep(store, tripId, epochMsToIstIso(Date.now()), {
      maxTicksPerBatch: 5,
    });
    completed = res.completed;
    stopped = res.stopped;
    if (completed || stopped) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  if (!completed && !stopped && SELF_FUNCTION_NAME) {
    await lambdaClient.send(
      new InvokeCommand({
        FunctionName: SELF_FUNCTION_NAME,
        InvocationType: 'Event',
        Payload: Buffer.from(JSON.stringify({ tripId })),
      })
    );
  }

  return { tripId, completed };
}
