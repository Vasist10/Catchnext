# Fog Mode · Catchnext

[![CI](https://github.com/Vasist10/Catchnext/actions/workflows/ci.yml/badge.svg)](https://github.com/Vasist10/Catchnext/actions/workflows/ci.yml)

> **Your 12302 Howrah Rajdhani is 18 minutes late. Your 21:55 Tejas Rajdhani connection at Kanpur Central is about 68% likely to be missed. Take the 00:20 Lichchhavi Express (14006).**

- **Live Demo (no sign-up):** [https://catchnext.amplify.app](https://catchnext.amplify.app)
- **Live API:** `https://dw10efsts6.execute-api.ap-south-1.amazonaws.com/prod` (`ap-south-1`)
- **Backup Demo Video:** _Add 2-minute recording link here before judging_

---

## Architecture

```mermaid
flowchart LR
  subgraph Client["Traveller (Mobile-first 360px+)"]
    WEB["React + Vite SPA\n(AWS Amplify Hosting)"]
  end

  subgraph Edge["API Path"]
    APIGW["API Gateway\n(HTTP API, 10 rps)"]
    API["api Lambda\n(read-only GETs)"]
  end

  subgraph Workers["Independent Workers"]
    EB["EventBridge Scheduler\n(every 1 min)"]
    MON["monitor Lambda\n(LiveAdapter)"]
    REP["replayRunner Lambda\n(async ReplayAdapter)"]
    DISP["notificationDispatcher\n(lease + backoff)"]
  end

  subgraph Core["Shared Pure Library"]
    FC["fog-core\n(arrival, risk, policy, ranker)"]
  end

  subgraph Data["DynamoDB (Zero Scans)"]
    T1[("FogTrips\ndue-index")]
    T2[("FogObservations")]
    T3[("FogAlerts\ndelivery-index outbox")]
    T4[("FogTimetable\nNDLS-CNB-PRYJ")]
  end

  subgraph Notify["Fan-out"]
    SNS["SNS FogModeAlerts\n(tripId filter policy)"]
    EMAIL["Email"]
    TG["telegramForwarder\n(SSM token + SQS DLQ)"]
  end

  WEB --> APIGW --> API
  API --> T1
  API --> T3
  API --> T4
  API -.async invoke.-> REP
  EB --> MON
  EB --> DISP
  MON --> T1 & T2 & T3 & T4
  REP --> T1 & T2 & T3 & T4
  DISP --> T3 --> SNS
  SNS --> EMAIL
  SNS --> TG
  API -.bundles.-> FC
  MON -.bundles.-> FC
  REP -.bundles.-> FC
```

## Short write-up

Winter fog turns Indian Railways connections into a timing problem: **when should you warn a traveller**, without crying wolf on noisy data or staying silent when updates stop?

Fog Mode scores every connection with a transparent, closed-form statistical model (`fog-core`) shared identically by the API, live monitor, and asynchronous replay runner:

$$\mu_S = (D + e) - (A + \hat{d} + \gamma a) - T, \qquad \sigma^2 = \sigma_0^2 + (\alpha m)^2 + (\beta a)^2 + \sigma_T^2 + \sigma_2^2$$

$$P(\text{miss}) = \Phi\left(-\frac{\mu_S}{\sigma}\right)$$

**Answers to the brief's hard parts:**
1. **Patchy updates:** Silence is never treated as "on time". Data age `a` widens `σ` by `β·a` and shifts expected delay upward by `γ·a`. After 10 silent minutes, an `UNCERTAIN` flag and single alert fire per silence episode.
2. **Variable platform-change time:** Three presets (`solo` 8m ± 2.5, `standard` 12m ± 3.5, `family` 20m ± 5.0) move `P(miss)` live — judges can switch presets mid-scenario and watch the gauge and recommendation jump immediately.
3. **Alert fatigue:** Hysteresis exit margins (`−0.10`), two-reading confirmation, a 5-minute cooldown (bypassed for `LIKELY_MISSED`), and an adaptive `AT_RISK` threshold (`0.35` when the next backup is >45 min away or missing, e.g. `12302 → 12310` with next backup `14006` at `00:20`).
4. **Reliable delivery:** State transitions and `PENDING` outbox records commit atomically in DynamoDB (`TransactWriteCommand` with optimistic concurrency on `trip.version`). A separate dispatcher claims records with a conditional lease, publishes to SNS (filtered per `tripId`), and retries transient failures with backoff.

## How we use AWS

| Service | Job |
| --- | --- |
| **Amplify Hosting** | Builds and hosts the React + TypeScript + Vite SPA from `Vasist10/Catchnext` |
| **API Gateway (HTTP API)** | Exposes 9 JSON endpoints, throttled to 10 req/s (burst 20), CORS locked to `https://catchnext.amplify.app` |
| **Lambda** (`arm64`, Node 22) | 5 bundled least-privilege functions (`api`, `monitor`, `replayRunner`, `notificationDispatcher`, `telegramForwarder`) |
| **EventBridge Scheduler** | Triggers `monitor` and `notificationDispatcher` every minute |
| **DynamoDB** | `FogTrips` (`due-index`), `FogObservations`, `FogAlerts` (`delivery-index`), `FogTimetable` — zero scans |
| **SNS** | Topic `FogModeAlerts` with per-trip `tripId` filter policy for email and Telegram fan-out |
| **SQS + SSM Parameter Store** | Dead-letter queue for failed Telegram forwards; SecureString storage for optional bot token & live rail API key |
| **CloudWatch & X-Ray** | Structured JSON decision logs, EMF metrics, alarms on monitor errors & DLQ depth, 14-day retention |

## Scenarios (golden-tested on real NDLS–CNB–PRYJ timings)

| Scenario | Expected alerts | Demonstrates |
| --- | --- | --- |
| `on_time` | None | No false alarms |
| `slipping_then_recovers` | None (`WATCH` only) | Hysteresis: no crying wolf |
| `slips_past_threshold` | `AT_RISK`, then `LIKELY_MISSED` (each naming `14006` at `00:20`) | Alert timing & fallback ranker |
| `feed_goes_silent` | One `UNCERTAIN`, then at most one `AT_RISK` | Staleness handling: never trust silence |

## Validation & benchmark (`npm run validate`)

Evaluated deterministically via [`validateModel.ts`](packages/backend/src/scripts/validateModel.ts) (saved in [`docs/validation-report.json`](docs/validation-report.json)) on a **2,000-trip synthetic log-normal winter-fog stress benchmark** (pass `--csv <path>` to evaluate real historical outcomes):

| Metric | Value |
| --- | --- |
| **Brier score** | `0.0824` |
| **Log-loss** | `0.2675` |
| **Arrival delay MAE** | `5.52 min` |
| **False-alert rate** (`P(miss) ≥ 0.50` but caught) | `16.7%` |
| **Missed-risk rate** (`P(miss) < 0.50` but missed) | `25.0%` |

| Predicted bin | Count | Mean predicted | Observed miss rate |
| --- | --- | --- | --- |
| 0–20% | 1,185 | 3.0% | 3.0% |
| 20–40% | 195 | 29.2% | 31.3% |
| 40–60% | 186 | 49.4% | 57.5% |
| 60–80% | 158 | 70.2% | 73.4% |
| 80–100% | 276 | 92.5% | 94.2% |

Notice the slight under-prediction in the 40–60% bin under right-skewed tail spikes — exactly the documented simplification of the normal approximation.

## Honesty & limitations

- **Timetable:** Train numbers, names, and scheduled timings on NDLS → CNB → PRYJ (e.g. `12302` Howrah Rajdhani, `12310` Tejas Rajdhani, `12034` Shatabdi, `12424` Dibrugarh Rajdhani, `12306` Kolkata Rajdhani, `20818` Bhubaneswar Tejas Rajdhani, `14006` Lichchhavi Express) are **published reference schedules**; **platform numbers are illustrative**.
- **Delay feed:** Replay mode uses **simulated delay feeds** badged `Simulated feed` in the UI so judging never depends on fragile third-party scrapers. A pluggable `LiveAdapter` sits behind the exact same `FeedAdapter` interface when `LIVE_RAIL_API_URL` is configured.
- **Model calibration:** Risk parameters (`σ₀ = 3`, `α = 0.08`, `β = 0.5`, `γ = 0.2`, `σ₂ = 1`) and transfer presets live in [`packages/fog-core/src/config.ts`](packages/fog-core/src/config.ts) as **starting assumptions**. The benchmark above is synthetic, not real historical IRCTC outcomes.
- **External delivery:** SNS email alerts require clicking the recipient confirmation link first. SMS is excluded due to India DLT registration timelines.

## Quick start (local, no AWS required)

```bash
npm install
npm run test:coverage
npm run validate
npm run build

# Terminal 1: local API + background replay worker + notifier (port 3001)
npm run local

# Terminal 2: React SPA (port 5173)
npm run dev:web
```

## Optional: Enable Telegram & Live Rail API on AWS

```powershell
# 1. Store Telegram bot token (from @BotFather) as SecureString
aws ssm put-parameter --name /fog-mode/telegram-bot-token --type SecureString --value "<TOKEN>" --region ap-south-1

# 2. (Optional) Store live rail API key as SecureString
aws ssm put-parameter --name /fog-mode/live-rail-api-key --type SecureString --value "<API_KEY>" --region ap-south-1

# 3. Redeploy with parameters enabled
npm run bundle:lambdas
sam deploy --template-file template.yaml --parameter-overrides `
  CorsOrigin=https://catchnext.amplify.app `
  TelegramChatId=<YOUR_CHAT_ID> `
  LiveRailApiUrl="<ENDPOINT_WITH_{trainNo}_AND_{date}>"
```

## Verify & deploy

```bash
npm run test:coverage   # Unit, property (fast-check), 20-way concurrency, golden scenarios, API & dispatcher tests
npm run bundle:lambdas  # esbuild bundle for all 5 Lambda handlers + data/
sam deploy --template-file template.yaml
npm run seed            # Seed published reference timetable into FogTimetable
API_URL=https://dw10efsts6.execute-api.ap-south-1.amazonaws.com/prod npm run smoke
```

## License

[MIT](LICENSE)
