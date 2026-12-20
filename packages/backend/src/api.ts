import { randomUUID } from 'node:crypto';
import {
  buildLiveTrainKey,
  buildReplayTrainKey,
  createTripRequestSchema,
  epochMsToIstIso,
  normalizeToIstIso,
  patchTripRequestSchema,
  restartReplayRequestSchema,
  validateCreateTripDomain,
  type FogStore,
  type TripRecord,
} from '@fog-mode/core';
import { loadStaticData } from './dataLoader.js';
import { evaluateTripOnceNow } from './runner.js';

export interface HttpRequestInput {
  method: string;
  path: string;
  body?: string | null;
}

export interface HttpResponseOutput {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

export interface ApiDependencies {
  store: FogStore;
  nowIso?: () => string;
  startReplayAsync?: (tripId: string) => Promise<void>;
  subscribeEmail?: (tripId: string, email: string) => Promise<void>;
  corsOrigin?: string;
}

function jsonResponse(
  statusCode: number,
  payload: unknown,
  corsOrigin: string
): HttpResponseOutput {
  return {
    statusCode,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': corsOrigin,
      'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS',
      'access-control-allow-headers': 'content-type',
    },
    body: JSON.stringify(payload),
  };
}

function errorResponse(
  statusCode: number,
  code: string,
  message: string,
  corsOrigin: string
): HttpResponseOutput {
  return jsonResponse(statusCode, { error: { code, message } }, corsOrigin);
}

function parseJsonBody(raw?: string | null): unknown {
  if (!raw || raw.trim() === '') return {};
  return JSON.parse(raw);
}

/**
 * Shared HTTP API router implementing all 9 endpoints from the architecture doc.
 * GET requests are strictly read-only and never advance replays or send alerts.
 */
export async function handleApiRequest(
  req: HttpRequestInput,
  deps: ApiDependencies
): Promise<HttpResponseOutput> {
  const corsOrigin = deps.corsOrigin ?? process.env.CORS_ORIGIN ?? '*';
  const method = req.method.toUpperCase();
  const path = req.path.replace(/\/+$/, '') || '/';
  const nowIso = deps.nowIso ? deps.nowIso() : epochMsToIstIso(Date.now());
  const staticData = loadStaticData();

  if (method === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: {
        'access-control-allow-origin': corsOrigin,
        'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS',
        'access-control-allow-headers': 'content-type',
      },
      body: '',
    };
  }

  // 1. GET /health
  if (method === 'GET' && path === '/health') {
    return jsonResponse(
      200,
      {
        ok: true,
        service: 'fog-mode-api',
        timestamp: nowIso,
        syntheticData: staticData.corridor.synthetic,
        scheduleType: 'published_reference',
        liveFeedConfigured: Boolean(process.env.LIVE_RAIL_API_URL),
        scenariosLoaded: staticData.scenarios.length,
      },
      corsOrigin
    );
  }

  // 2. GET /scenarios
  if (method === 'GET' && path === '/scenarios') {
    return jsonResponse(
      200,
      {
        scenarios: staticData.scenarios.map((s) => ({
          id: s.id,
          title: s.title,
          description: s.description,
          demonstrates: s.demonstrates,
          expectedAlerts: s.expectedAlerts,
          virtualStart: s.virtualStart,
          virtualEnd: s.virtualEnd,
        })),
      },
      corsOrigin
    );
  }

  // 3. GET /corridor
  if (method === 'GET' && path === '/corridor') {
    return jsonResponse(200, staticData.corridor, corsOrigin);
  }

  // 4. POST /trips
  if (method === 'POST' && path === '/trips') {
    let parsedJson: unknown;
    try {
      parsedJson = parseJsonBody(req.body);
    } catch {
      return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.', corsOrigin);
    }

    const parsed = createTripRequestSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return errorResponse(
        400,
        'VALIDATION_ERROR',
        parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
        corsOrigin
      );
    }

    const data = parsed.data;
    const knownStations = new Set(staticData.stationMap.keys());
    const knownScenarios = new Set(staticData.scenarioMap.keys());
    const domainError = validateCreateTripDomain(data, knownStations, knownScenarios);
    if (domainError) {
      return errorResponse(400, domainError.code, domainError.message, corsOrigin);
    }

    const transferStation = data.leg1.transferStation.toUpperCase();
    const destination = data.leg2.destination.toUpperCase();
    const schedArrIso = normalizeToIstIso(data.leg1.date, data.leg1.schedArr);
    const schedDepIso = normalizeToIstIso(data.leg1.date, data.leg2.schedDep);
    const scenarioId = data.mode === 'replay' ? (data.scenarioId ?? 'slips_past_threshold') : undefined;
    const scenario = scenarioId ? staticData.scenarioMap.get(scenarioId) : undefined;
    const stationWalkAddOnMin = staticData.stationMap.get(transferStation)?.walkAddOnMin ?? 0;

    const tripId = randomUUID();
    const email = data.contact?.email?.trim() ? data.contact.email.trim() : undefined;
    const expiresAt = Math.floor(Date.parse(schedDepIso) / 1000) + 48 * 3600;
    const initialEvalTime = scenario ? scenario.virtualStart : nowIso;

    const trip: TripRecord = {
      tripId,
      status: 'ACTIVE',
      version: 1,
      nextEvalAt: initialEvalTime,
      mode: data.mode,
      scenarioId,
      replayStartedAt: data.mode === 'replay' ? nowIso : undefined,
      replaySpeed: data.mode === 'replay' ? data.speed : undefined,
      replayCursorTime: undefined,
      replayLastEventIndex: -1,
      replayCompleted: false,
      leg1: {
        trainNo: data.leg1.trainNo,
        date: data.leg1.date,
        transferStation,
        schedArr: schedArrIso,
      },
      leg2: {
        trainNo: data.leg2.trainNo,
        schedDep: schedDepIso,
        destination,
      },
      preset: data.preset,
      stationWalkAddOnMin,
      contact: email ? { email } : undefined,
      alertState: 'OK',
      pendingState: null,
      pendingCount: 0,
      alertSeq: 0,
      hasAlerted: false,
      lastAlertAt: null,
      lastAlertRisk: null,
      lastAlertBackupKey: null,
      uncertainAlertedForObsAt: null,
      lastEval: null,
      evalHistory: [],
      createdAt: nowIso,
      updatedAt: nowIso,
      expiresAt,
    };

    await deps.store.putTrip(trip);

    if (email && deps.subscribeEmail) {
      await deps.subscribeEmail(tripId, email).catch((err) => {
        console.warn('Email subscription skipped/failed', { tripId, err: String(err) });
      });
    }

    const evaluatedTrip = await evaluateTripOnceNow(deps.store, tripId, initialEvalTime);

    if (data.mode === 'replay' && deps.startReplayAsync) {
      await deps.startReplayAsync(tripId);
    }

    return jsonResponse(
      201,
      {
        tripId,
        status: evaluatedTrip?.status ?? trip.status,
        mode: trip.mode,
        scenarioId: trip.scenarioId,
        replaySpeed: trip.replaySpeed,
        evaluation: evaluatedTrip?.lastEval ?? null,
      },
      corsOrigin
    );
  }

  // Match /trips/{id}...
  const tripMatch = path.match(/^\/trips\/([^/]+)$/);
  const alertsMatch = path.match(/^\/trips\/([^/]+)\/alerts$/);
  const timelineMatch = path.match(/^\/trips\/([^/]+)\/timeline$/);
  const restartMatch = path.match(/^\/trips\/([^/]+)\/replay\/restart$/);

  // 5. GET /trips/{id} (read-only)
  if (method === 'GET' && tripMatch) {
    const tripId = decodeURIComponent(tripMatch[1]!);
    const trip = await deps.store.getTrip(tripId);
    if (!trip) {
      return errorResponse(404, 'TRIP_NOT_FOUND', `Trip ${tripId} not found.`, corsOrigin);
    }
    return jsonResponse(
      200,
      {
        tripId: trip.tripId,
        status: trip.status,
        version: trip.version,
        mode: trip.mode,
        scenarioId: trip.scenarioId,
        replaySpeed: trip.replaySpeed,
        replayCompleted: Boolean(trip.replayCompleted),
        preset: trip.preset,
        leg1: trip.leg1,
        leg2: trip.leg2,
        hasEmail: Boolean(trip.contact?.email),
        alertState: trip.alertState,
        evaluation: trip.lastEval,
        createdAt: trip.createdAt,
        updatedAt: trip.updatedAt,
      },
      corsOrigin
    );
  }

  // 6. PATCH /trips/{id} (change preset or stop trip)
  if (method === 'PATCH' && tripMatch) {
    const tripId = decodeURIComponent(tripMatch[1]!);
    const trip = await deps.store.getTrip(tripId);
    if (!trip) {
      return errorResponse(404, 'TRIP_NOT_FOUND', `Trip ${tripId} not found.`, corsOrigin);
    }

    let parsedJson: unknown;
    try {
      parsedJson = parseJsonBody(req.body);
    } catch {
      return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.', corsOrigin);
    }

    const parsed = patchTripRequestSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return errorResponse(
        400,
        'VALIDATION_ERROR',
        parsed.error.issues.map((i) => i.message).join('; '),
        corsOrigin
      );
    }

    const nextTrip: TripRecord = {
      ...trip,
      preset: parsed.data.preset ?? trip.preset,
      status: parsed.data.status ?? trip.status,
      updatedAt: nowIso,
    };

    await deps.store.commitTripEvaluation(trip.version, nextTrip, null);

    let updated = nextTrip;
    if (parsed.data.preset !== undefined && nextTrip.status !== 'STOPPED') {
      const evalTime =
        nextTrip.mode === 'replay'
          ? (nextTrip.replayCursorTime ?? nextTrip.lastEval?.evaluatedAt ?? nowIso)
          : nowIso;
      const reEvaluated = await evaluateTripOnceNow(deps.store, tripId, evalTime);
      if (reEvaluated) updated = reEvaluated;
    }

    return jsonResponse(
      200,
      {
        tripId: updated.tripId,
        status: updated.status,
        preset: updated.preset,
        version: updated.version,
        evaluation: updated.lastEval,
      },
      corsOrigin
    );
  }

  // 7. GET /trips/{id}/alerts (read-only)
  if (method === 'GET' && alertsMatch) {
    const tripId = decodeURIComponent(alertsMatch[1]!);
    const trip = await deps.store.getTrip(tripId);
    if (!trip) {
      return errorResponse(404, 'TRIP_NOT_FOUND', `Trip ${tripId} not found.`, corsOrigin);
    }
    const alerts = await deps.store.listAlerts(tripId, 50);
    return jsonResponse(200, { tripId, alerts }, corsOrigin);
  }

  // 8. GET /trips/{id}/timeline (read-only, max 120 points)
  if (method === 'GET' && timelineMatch) {
    const tripId = decodeURIComponent(timelineMatch[1]!);
    const trip = await deps.store.getTrip(tripId);
    if (!trip) {
      return errorResponse(404, 'TRIP_NOT_FOUND', `Trip ${tripId} not found.`, corsOrigin);
    }
    const trainKey =
      trip.mode === 'replay'
        ? buildReplayTrainKey(trip.tripId, trip.leg1.trainNo)
        : buildLiveTrainKey(trip.leg1.trainNo, trip.leg1.date);
    const observations = await deps.store.listObservations(trainKey, 120);
    const history = trip.evalHistory.slice(-120);
    return jsonResponse(
      200,
      {
        tripId,
        mode: trip.mode,
        observations,
        history,
      },
      corsOrigin
    );
  }

  // 9. POST /trips/{id}/replay/restart
  if (method === 'POST' && restartMatch) {
    const tripId = decodeURIComponent(restartMatch[1]!);
    const trip = await deps.store.getTrip(tripId);
    if (!trip) {
      return errorResponse(404, 'TRIP_NOT_FOUND', `Trip ${tripId} not found.`, corsOrigin);
    }
    if (trip.mode !== 'replay') {
      return errorResponse(400, 'NOT_REPLAY_TRIP', 'Only replay trips can be restarted.', corsOrigin);
    }

    let parsedJson: unknown = {};
    try {
      parsedJson = parseJsonBody(req.body);
    } catch {
      return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.', corsOrigin);
    }
    const parsed = restartReplayRequestSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return errorResponse(
        400,
        'VALIDATION_ERROR',
        parsed.error.issues.map((i) => i.message).join('; '),
        corsOrigin
      );
    }

    const scenario = staticData.scenarioMap.get(trip.scenarioId ?? '');
    const startTime = scenario?.virtualStart ?? nowIso;
    const speed = parsed.data.speed ?? trip.replaySpeed ?? 60;

    const resetTrip: TripRecord = {
      ...trip,
      status: 'ACTIVE',
      replayStartedAt: nowIso,
      replaySpeed: speed,
      replayCursorTime: undefined,
      replayLastEventIndex: -1,
      replayCompleted: false,
      nextEvalAt: startTime,
      alertState: 'OK',
      pendingState: null,
      pendingCount: 0,
      hasAlerted: false,
      lastAlertAt: null,
      lastAlertRisk: null,
      lastAlertBackupKey: null,
      uncertainAlertedForObsAt: null,
      evalHistory: [],
      lastEval: null,
      updatedAt: nowIso,
    };

    await deps.store.commitTripEvaluation(trip.version, resetTrip, null);
    const evaluated = await evaluateTripOnceNow(deps.store, tripId, startTime);
    if (deps.startReplayAsync) {
      await deps.startReplayAsync(tripId);
    }

    return jsonResponse(
      200,
      {
        tripId,
        status: evaluated?.status ?? 'ACTIVE',
        replaySpeed: speed,
        evaluation: evaluated?.lastEval ?? null,
      },
      corsOrigin
    );
  }

  return errorResponse(404, 'NOT_FOUND', `No route matches ${method} ${path}`, corsOrigin);
}
