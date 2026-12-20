import { createServer } from 'node:http';
import { InMemoryFogStore, epochMsToIstIso } from '@fog-mode/core';
import { handleApiRequest } from './api.js';
import { loadStaticData } from './dataLoader.js';
import { dispatchPendingAlerts, type NotificationPublisher } from './dispatcher.js';
import { runReplayStep } from './runner.js';

const PORT = Number(process.env.PORT ?? 3001);

async function main() {
  const staticData = loadStaticData();
  const store = new InMemoryFogStore();
  await store.putTimetableItems(staticData.timetable);

  const activeReplays = new Set<string>();

  const localPublisher: NotificationPublisher = {
    async publish(alert) {
      console.log(
        `[local-notifier] ALERT ${alert.type} trip=${alert.tripId} id=${alert.alertId}: ${alert.message}`
      );
      return { channel: 'sns', messageId: `local-${alert.alertId}` };
    },
  };

  // Independent background replay + outbox dispatcher loop (does NOT rely on GET polling)
  setInterval(async () => {
    const nowIso = epochMsToIstIso(Date.now());
    for (const tripId of [...activeReplays]) {
      try {
        const res = await runReplayStep(store, tripId, nowIso, { maxTicksPerBatch: 5 });
        if (res.completed || res.stopped) {
          activeReplays.delete(tripId);
        }
      } catch (err) {
        console.error('[local-replay-error]', tripId, err);
      }
    }
    try {
      await dispatchPendingAlerts(store, localPublisher, nowIso, 25);
    } catch (err) {
      console.error('[local-dispatcher-error]', err);
    }
  }, 1000);

  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', async () => {
      try {
        const rawUrl = req.url ?? '/';
        const path = rawUrl.split('?')[0] ?? '/';
        const body = Buffer.concat(chunks).toString('utf8');
        const out = await handleApiRequest(
          {
            method: req.method ?? 'GET',
            path,
            body,
          },
          {
            store,
            corsOrigin: '*',
            startReplayAsync: async (tripId) => {
              activeReplays.add(tripId);
            },
          }
        );
        res.writeHead(out.statusCode, out.headers);
        res.end(out.body);
      } catch (err) {
        console.error('[local-api-error]', err);
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } }));
      }
    });
  });

  server.listen(PORT, () => {
    console.log(
      `Fog Mode local server listening on http://localhost:${PORT} (synthetic corridor, in-memory store)`
    );
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
