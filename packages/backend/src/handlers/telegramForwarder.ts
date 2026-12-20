import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import type { SNSEvent } from 'aws-lambda';

const ssm = new SSMClient({});
const TOKEN_PARAM = process.env.TELEGRAM_BOT_TOKEN_PARAM ?? '';
const CHAT_ID = process.env.TELEGRAM_CHAT_ID ?? '';

let cachedToken: string | null = null;

async function getBotToken(): Promise<string> {
  if (cachedToken) return cachedToken;
  if (!TOKEN_PARAM) {
    throw new Error('TELEGRAM_BOT_TOKEN_PARAM is not configured');
  }
  const res = await ssm.send(
    new GetParameterCommand({
      Name: TOKEN_PARAM,
      WithDecryption: true,
    })
  );
  if (!res.Parameter?.Value) {
    throw new Error('Telegram bot token parameter is empty');
  }
  cachedToken = res.Parameter.Value;
  return cachedToken;
}

/**
 * Optional SNS subscriber Lambda forwarding alert messages to a Telegram chat.
 * Bot token is read from SSM Parameter Store (SecureString). Failures go to DLQ.
 */
export async function handler(event: SNSEvent): Promise<{ forwarded: number }> {
  if (!CHAT_ID) {
    console.log('TELEGRAM_CHAT_ID not set; skipping Telegram forward');
    return { forwarded: 0 };
  }

  const token = await getBotToken();
  let forwarded = 0;

  for (const record of event.Records) {
    let text = record.Sns.Message;
    try {
      const parsed = JSON.parse(record.Sns.Message) as { message?: string; type?: string };
      if (parsed.message) {
        text = `[Fog Mode · ${parsed.type ?? 'ALERT'}]\n${parsed.message}`;
      }
    } catch {
      // Send raw text if not JSON
    }

    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: CHAT_ID, text }),
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Telegram API error ${res.status}: ${body}`);
    }
    forwarded += 1;
  }

  return { forwarded };
}
