/**
 * Post-deploy smoke test:
 * 1. Checks GET /health
 * 2. Starts a replay at 120x
 * 3. Does NOT poll GET /trips/{id} during the wait window
 * 4. Checks GET /trips/{id}/alerts and asserts at least one outbox alert was created independently
 */
const API_URL = (process.env.API_URL ?? process.env.VITE_API_URL ?? 'http://localhost:3001').replace(/\/+$/, '');
const WAIT_MS = Number(process.env.SMOKE_WAIT_MS ?? 22_000);

async function main() {
  const healthRes = await fetch(`${API_URL}/health`);
  if (!healthRes.ok) {
    throw new Error(`GET /health failed: ${healthRes.status}`);
  }
  console.log('GET /health OK:', await healthRes.text());

  const createRes = await fetch(`${API_URL}/trips`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      leg1: { trainNo: '12302', date: '2026-12-21', transferStation: 'CNB', schedArr: '21:30' },
      leg2: { trainNo: '12310', schedDep: '21:55', destination: 'PRYJ' },
      preset: 'standard',
      mode: 'replay',
      scenarioId: 'slips_past_threshold',
      speed: 120,
    }),
  });
  if (createRes.status !== 201) {
    throw new Error(`POST /trips failed: ${createRes.status} ${await createRes.text()}`);
  }
  const created = (await createRes.json()) as { tripId: string };
  console.log(`Created replay trip ${created.tripId} at 120x. Waiting ${WAIT_MS}ms without polling...`);

  await new Promise((r) => setTimeout(r, WAIT_MS));

  const alertsRes = await fetch(`${API_URL}/trips/${created.tripId}/alerts`);
  if (!alertsRes.ok) {
    throw new Error(`GET /alerts failed: ${alertsRes.status}`);
  }
  const data = (await alertsRes.json()) as { alerts: Array<{ type: string; deliveryStatus: string; message: string }> };
  console.log(`Alerts created without GET polling: ${data.alerts.length}`);
  for (const a of data.alerts) {
    console.log(` - [${a.type}] (${a.deliveryStatus}) ${a.message}`);
  }
  if (data.alerts.length === 0) {
    throw new Error('Smoke test failed: expected at least 1 alert created independently of GET polling.');
  }
  console.log('Smoke test PASSED.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
