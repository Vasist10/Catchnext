import { InMemoryFogStore } from '@fog-mode/core';
import { describe, expect, it } from 'vitest';
import { handleApiRequest } from '../src/api.js';
import { loadStaticData } from '../src/dataLoader.js';

async function setup() {
  const store = new InMemoryFogStore();
  const data = loadStaticData();
  await store.putTimetableItems(data.timetable);
  const startedReplays: string[] = [];
  const call = (method: string, path: string, body?: unknown) =>
    handleApiRequest(
      { method, path, body: body !== undefined ? JSON.stringify(body) : undefined },
      {
        store,
        nowIso: () => '2026-12-21T17:40:00+05:30',
        startReplayAsync: async (tripId) => {
          startedReplays.push(tripId);
        },
      }
    );
  return { store, call, startedReplays };
}

describe('API contract', () => {
  it('GET /health, /scenarios, /corridor return 200', async () => {
    const { call } = await setup();
    const health = await call('GET', '/health');
    expect(health.statusCode).toBe(200);
    expect(JSON.parse(health.body).ok).toBe(true);

    const scenarios = await call('GET', '/scenarios');
    expect(scenarios.statusCode).toBe(200);
    expect(JSON.parse(scenarios.body).scenarios).toHaveLength(4);

    const corridor = await call('GET', '/corridor');
    expect(corridor.statusCode).toBe(200);
    expect(JSON.parse(corridor.body).scheduleType).toBe('published_reference');
  });

  it('rejects invalid transfer windows, unknown stations, and invalid email with 400', async () => {
    const { call } = await setup();

    const arrAfterDep = await call('POST', '/trips', {
      leg1: { trainNo: '90001', date: '2026-12-21', transferStation: 'CNB', schedArr: '19:30' },
      leg2: { trainNo: '90002', schedDep: '19:10', destination: 'PRYJ' },
    });
    expect(arrAfterDep.statusCode).toBe(400);
    expect(JSON.parse(arrAfterDep.body).error.code).toBe('INVALID_WINDOW');

    const tooShort = await call('POST', '/trips', {
      leg1: { trainNo: '90001', date: '2026-12-21', transferStation: 'CNB', schedArr: '19:07' },
      leg2: { trainNo: '90002', schedDep: '19:10', destination: 'PRYJ' },
    });
    expect(tooShort.statusCode).toBe(400);
    expect(JSON.parse(tooShort.body).error.code).toBe('WINDOW_TOO_SHORT');

    const tooLong = await call('POST', '/trips', {
      leg1: { trainNo: '90001', date: '2026-12-21', transferStation: 'CNB', schedArr: '12:00' },
      leg2: { trainNo: '90002', schedDep: '19:10', destination: 'PRYJ' },
    });
    expect(tooLong.statusCode).toBe(400);
    expect(JSON.parse(tooLong.body).error.code).toBe('WINDOW_TOO_LONG');

    const badStation = await call('POST', '/trips', {
      leg1: { trainNo: '90001', date: '2026-12-21', transferStation: 'XYZ', schedArr: '18:40' },
      leg2: { trainNo: '90002', schedDep: '19:10', destination: 'PRYJ' },
    });
    expect(badStation.statusCode).toBe(400);
    expect(JSON.parse(badStation.body).error.code).toBe('UNKNOWN_STATION');

    const badEmail = await call('POST', '/trips', {
      leg1: { trainNo: '90001', date: '2026-12-21', transferStation: 'CNB', schedArr: '18:40' },
      leg2: { trainNo: '90002', schedDep: '19:10', destination: 'PRYJ' },
      contact: { email: 'not-an-email' },
    });
    expect(badEmail.statusCode).toBe(400);
  });

  it('returns 404 for unknown trip ID', async () => {
    const { call } = await setup();
    const res = await call('GET', '/trips/does-not-exist');
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body).error.code).toBe('TRIP_NOT_FOUND');
  });

  it('creates trip, triggers async replay, keeps GET read-only, allows preset PATCH and restart', async () => {
    const { call, startedReplays } = await setup();

    const created = await call('POST', '/trips', {
      leg1: { trainNo: '90001', date: '2026-12-21', transferStation: 'CNB', schedArr: '18:40' },
      leg2: { trainNo: '90002', schedDep: '19:10', destination: 'PRYJ' },
      preset: 'standard',
      mode: 'replay',
      scenarioId: 'slips_past_threshold',
      speed: 60,
    });
    expect(created.statusCode).toBe(201);
    const body = JSON.parse(created.body);
    expect(body.tripId).toBeTruthy();
    expect(body.evaluation).not.toBeNull();
    expect(startedReplays).toEqual([body.tripId]);

    // GET is read-only (does not increment version)
    const get1 = await call('GET', `/trips/${body.tripId}`);
    const get2 = await call('GET', `/trips/${body.tripId}`);
    expect(JSON.parse(get1.body).version).toBe(JSON.parse(get2.body).version);

    // PATCH preset immediately re-evaluates
    const patched = await call('PATCH', `/trips/${body.tripId}`, { preset: 'family' });
    expect(patched.statusCode).toBe(200);
    expect(JSON.parse(patched.body).preset).toBe('family');
    expect(JSON.parse(patched.body).evaluation.inputs.transferMin).toBe(20);

    // Alerts and timeline endpoints return valid arrays
    const alerts = await call('GET', `/trips/${body.tripId}/alerts`);
    expect(alerts.statusCode).toBe(200);
    expect(Array.isArray(JSON.parse(alerts.body).alerts)).toBe(true);

    const timeline = await call('GET', `/trips/${body.tripId}/timeline`);
    expect(timeline.statusCode).toBe(200);
    expect(JSON.parse(timeline.body).history.length).toBeLessThanOrEqual(120);

    // Restart replay resets and starts async runner again
    const restarted = await call('POST', `/trips/${body.tripId}/replay/restart`, { speed: 120 });
    expect(restarted.statusCode).toBe(200);
    expect(JSON.parse(restarted.body).replaySpeed).toBe(120);
    expect(startedReplays).toHaveLength(2);
  });
});
