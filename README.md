# Fog Mode

> Your first train is 20 minutes late. Your connection is 67% likely to be missed. Here is the 19:55.

Fog Mode tells a traveller, with a **model-estimated probability**, when a late first train puts their connection at risk, and names the next train to catch. Every score shows the exact numbers behind it, and alerts fire only when risk persists and the backup situation justifies interrupting you.

## How to run locally (no AWS needed)

```bash
npm install
npm run test:coverage
npm run build

# Terminal 1: local API + background replay worker + local notifier (port 3001)
npm run local

# Terminal 2: mobile-first React SPA (port 5173, proxied to /api -> :3001)
npm run dev:web
```

Open `http://localhost:5173`, pick a scenario (e.g., `Slips past threshold`), and watch the risk gauge, "Why this number" breakdown, backup ranker, and alert outbox update live.

## Smoke test (proves replay runs independently of GET polling)

```bash
# With `npm run local` running (or pass API_URL=https://... after sam deploy):
npm run smoke
```

## How we use AWS

| Service | Role |
| --- | --- |
| **Amplify Hosting** | Hosts the React + TypeScript + Vite SPA (`VITE_API_URL`) |
| **API Gateway (HTTP API)** | Exposes 9 JSON endpoints (`/trips`, `/scenarios`, `/corridor`, `/health`), throttled to 10 rps / burst 20 |
| **Lambda** | `api`, `monitor`, `replayRunner`, `notificationDispatcher`, and optional `telegramForwarder` sharing `fog-core` |
| **EventBridge Scheduler** | Triggers `monitor` and `notificationDispatcher` every minute |
| **DynamoDB** | `FogTrips` (`due-index`), `FogObservations`, `FogAlerts` (`delivery-index` outbox), `FogTimetable` — zero scans |
| **SNS** | Topic `FogModeAlerts` with per-trip `tripId` filter policy for email and optional Telegram fan-out |
| **CloudWatch & X-Ray** | Structured JSON decision logs, EMF metrics, alarms on monitor errors and Telegram DLQ |

Deploy backend (`ap-south-1`):

```bash
npm run build
sam build
sam deploy
npm run seed   # seeds data/timetable.json into FogTimetable
```

## Architecture & honesty note

- **Synthetic data & simulated feed:** The NDLS → CNB → PRYJ corridor, timetable (`data/timetable.json`), and all four replay scenarios (`data/scenarios/*.json`) are **synthetic** and badged `Simulated feed` / `Synthetic data` in the UI.
- **Model-estimated probabilities:** Default risk parameters (`σ₀ = 3`, `α = 0.08`, `β = 0.5`, `γ = 0.2`, `σ₂ = 1`) and transfer presets (`solo` 8m, `standard` 12m, `family` 20m) are documented starting assumptions in [`packages/fog-core/src/config.ts`](packages/fog-core/src/config.ts), not yet calibrated against historical trip outcomes.
- **Never trust silence:** Data age > 10 minutes sets `UNCERTAIN`, widens uncertainty `σ`, shifts expected delay upward by `γ·a`, and fires one `UNCERTAIN` alert per silence episode.
- **Transactional alert outbox:** State transitions and `PENDING` outbox records commit atomically (optimistic concurrency on `trip.version`), with zero direct SNS calls inside the evaluation path. Retries use exponential backoff up to 3 attempts.

## Scenarios verified by golden tests

| Scenario | Expected alerts | Demonstrates |
| --- | --- | --- |
| `on_time` | None | No false alarms |
| `slipping_then_recovers` | None (`WATCH` only) | Hysteresis: no crying wolf |
| `slips_past_threshold` | `AT_RISK`, then `LIKELY_MISSED` (each with backup `90004` at `19:55`) | Alert timing & fallback ranker |
| `feed_goes_silent` | One `UNCERTAIN`, then at most one `AT_RISK` | Staleness handling |

## Repository layout

- `packages/fog-core` — pure TypeScript risk, arrival, ranker, alert policy, templates, scenarios, validation, and in-memory transactional store (≥95% line coverage target)
- `packages/backend` — HTTP API router, DynamoDB store, async replay runner, outbox dispatcher, 5 Lambda handlers, seed & smoke scripts, and `localServer.ts`
- `packages/web` — mobile-first React + TypeScript + Vite SPA (360px+, high contrast, `prefers-reduced-motion`)
- `data/` — synthetic corridor, timetable, and 4 replay scenarios
- `template.yaml` / `samconfig.toml` — AWS SAM template and deployment config (`ap-south-1`)

## License

[MIT](LICENSE)
