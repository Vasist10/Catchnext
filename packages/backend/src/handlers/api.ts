import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { SNSClient, SubscribeCommand } from '@aws-sdk/client-sns';
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { handleApiRequest } from '../api.js';
import { createDynamoStoreFromEnv } from '../dynamoStore.js';

const store = createDynamoStoreFromEnv();
const lambdaClient = new LambdaClient({});
const snsClient = new SNSClient({});

const REPLAY_RUNNER_FUNCTION = process.env.REPLAY_RUNNER_FUNCTION_NAME ?? '';
const ALERT_TOPIC_ARN = process.env.ALERT_TOPIC_ARN ?? '';

export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  const method = event.requestContext.http.method;
  const stage = event.requestContext.stage;
  const rawPath = event.rawPath;
  const path =
    stage && stage !== '$default' && rawPath.startsWith(`/${stage}/`)
      ? rawPath.slice(stage.length + 1)
      : stage && stage !== '$default' && rawPath === `/${stage}`
        ? '/'
        : rawPath;
  const body = event.isBase64Encoded && event.body
    ? Buffer.from(event.body, 'base64').toString('utf8')
    : event.body;

  return handleApiRequest(
    { method, path, body },
    {
      store,
      corsOrigin: process.env.CORS_ORIGIN ?? '*',
      startReplayAsync: async (tripId) => {
        if (!REPLAY_RUNNER_FUNCTION) return;
        await lambdaClient.send(
          new InvokeCommand({
            FunctionName: REPLAY_RUNNER_FUNCTION,
            InvocationType: 'Event',
            Payload: Buffer.from(JSON.stringify({ tripId })),
          })
        );
      },
      subscribeEmail: async (tripId, email) => {
        if (!ALERT_TOPIC_ARN) return;
        await snsClient.send(
          new SubscribeCommand({
            TopicArn: ALERT_TOPIC_ARN,
            Protocol: 'email',
            Endpoint: email,
            Attributes: {
              FilterPolicy: JSON.stringify({ tripId: [tripId] }),
            },
          })
        );
      },
    }
  );
}
