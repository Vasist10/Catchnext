Fog Mode: architecture and design
Dec 20, 2026 · @vasist
Overview
Fog Mode tells a traveller, with a model-estimated probability, when a late first train puts their connection at risk, and names the next train to catch. Probabilities are estimates until validated and calibrated against historical trips. The traveller enters both legs of a trip and picks how much time they need to change platforms. The current probability is model-estimated, not claimed to be calibrated against historical outcomes. The system watches the first train, scores the connection every minute, and sends an alert only when the risk and the available backups justify one.
Goals
• Answer the brief’s hard part: when to alert, given patchy train updates and a platform-change time that varies by person.
• Run end to end on AWS serverless: EventBridge Scheduler, Lambda, DynamoDB, SNS, API Gateway and Amplify.
• Survive judging: every demo runs from recorded scenarios, so no live feed is needed.
• Be explainable: every score and alert shows the numbers behind it.
Non-goals
• Booking, payments or seat availability.
• Trips with more than two legs, user accounts, native apps.
• SMS delivery (India’s DLT registration makes it unrealistic for this timeline).
Success criteria
• Scenario on_time and scenario slipping_then_recovers send zero alerts.
• Scenario slips_past_threshold sends one AT_RISK alert, then one LIKELY_MISSED escalation, each naming a backup train.
• Scenario feed_goes_silent sends one UNCERTAIN alert saying the train’s updates have stopped, and at most one AT_RISK escalation after it.
• Two simultaneous evaluations of one trip create one alert/outbox record for the same state transition. Delivery retries are tracked; external exactly-once delivery is not assumed.
• A public URL works with no sign-up, and a trip is created and scored in under 3 seconds.
The problem and how we answer it
The brief asks for a heads-up when a connection is at risk, and says the hard part is deciding when to send it. Each difficulty it names maps to a specific design decision below.
Brief’s difficulty	Our answer	Section
Train updates are patchy	Staleness widens the uncertainty and pushes the expected delay upward. Silence is never treated as “on time”. An UNCERTAIN flag appears after 10 minutes without an update.	Risk model
Platform-change time varies	Three presets (solo 8, standard 12, family 20 minutes), each with its own spread. The traveller can change the preset live and watch the score move.	Risk model
When to send an alert	Probability thresholds with hysteresis, a two-reading confirmation, a cooldown, and an earlier trigger when the next backup is far away.	Alert policy
The next service you could take	A ranker that scores every later departure with the same model and returns the earliest one that is at least 80% catchable.	Fallback ranker
Positioning against Cutoff
Cutoff is another entry for this hackathon. Going by its README, it asks a different question: which booking-change deadline can a delayed traveller still meet. It has no live feed, notification sender or alerting, and lists “watch before you travel” as roadmap work. We have read the README only, not the code.
	Cutoff (per its README)	Fog Mode
Core question	Which booking deadline can I still meet?	Will I make my connection, and when should I be told?
Monitoring and alerts	None today; roadmap item	The core of the product
AWS in the request path	Amplify hosting; Cedar rules run locally; Verified Permissions and Bedrock are optional	EventBridge, Lambda, DynamoDB, SNS, API Gateway, Amplify
Strength	Polish, formal verification of access rules, a five-person user test	A probabilistic alert decision and a running event-driven pipeline
We cannot out-document a team that spent days on it. We win on fit to the brief and on a live, observable alert, and we borrow three habits: a concrete opening line, a demo URL that needs no sign-up, and published test results.
System architecture
Two execution paths share one scoring library and four DynamoDB tables: the traveller path handles trip setup and read requests, while independent workers advance replay scenarios and monitor live trips. Replay progress and alert delivery do not depend on the browser remaining open.
[widget]
The highlighted fog-core library is bundled into the API, replay and monitor workers, so replay and live evaluation use the same prediction, risk and alert-policy code.
Traveller path. The web app calls API Gateway, which invokes the API Lambda. It validates and stores trips, starts replay jobs, and returns persisted evaluation state. GET requests are read-only and never advance a replay or send notifications.
Replay path. Creating or restarting a replay starts an asynchronous replay runner. The runner advances the scenario using its virtual clock, writes observations, and invokes the shared evaluation pipeline independently of browser polling. The UI only reads the latest persisted state.
Monitor path. EventBridge Scheduler wakes the monitor Lambda every minute. It fetches one observation per unique train, scores each active live trip, applies the alert policy and writes alert intent to the outbox. A notification dispatcher publishes pending alerts to SNS and retries failures. SNS delivers email directly and can hand Telegram messages to a small forwarder Lambda.
Design principles
1. Never trust silence: missing data increases uncertainty and can trigger an UNCERTAIN warning.
2. One shared prediction and risk pipeline is used by replay and live evaluation.
3. Alert intent is persisted atomically before delivery; delivery is retryable and idempotent by alertId where supported.
4. Everything the traveller sees comes from the same persisted evaluation used by the alert policy.
5. Replay runs independently of the browser; only the feed adapter and clock differ.
Components
The system uses an API Lambda, a monitor Lambda, an asynchronous replay runner, a notification dispatcher and an optional Telegram forwarder. They share one core library, four tables and one topic. The additional workers separate replay execution and reliable delivery from user-facing requests without introducing a large distributed platform.
Component	AWS service	Responsibility
Web app	Amplify Hosting	React single-page app. Creates trips, shows the live risk gauge, the “why” breakdown, backup trains and alert history. Polls every 3 seconds.
HTTP API	API Gateway (HTTP API)	Routes /trips, /scenarios and /health to the api Lambda. Throttled to 10 requests per second per stage.
api Lambda	Lambda (Node.js, TypeScript)	Validates and stores trips, returns the latest persisted evaluation, starts/restarts replay jobs and changes the preset. GET requests are read-only.
monitor Lambda	Lambda, EventBridge Scheduler	Runs every minute. Loads due active live trips, fetches one observation per unique train, evaluates each trip and atomically records alert intent in the outbox.
fog-core library	Bundled into API, replay runner and monitor Lambdas	Pure functions with no AWS calls: arrival prediction, uncertainty, risk, policy, ranker, scenarios and feed adapters. Fully unit-tested offline.
Feed adapters	Inside fog-core	ReplayAdapter reads recorded scenarios against a virtual clock; LiveAdapter is a stretch goal behind the same interface.
Trips table	DynamoDB FogTrips	One item per trip, including its alert state.
Observations table	DynamoDB FogObservations	Time series of train delay reports, with a TTL.
Alerts and outbox table	DynamoDB FogAlerts	Durable alert history plus pending notification intents and delivery state.
Timetable table	DynamoDB FogTimetable	Static sample timetable used by the fallback ranker.
Alert topic	SNS FogModeAlerts	Fan-out to email subscribers and to the Telegram forwarder.
replayRunner Lambda	Lambda (asynchronous)	Advances replay scenarios on a virtual clock, persists observations/evaluations and checkpoints progress; independent of browser polling.
notificationDispatcher Lambda	Lambda, EventBridge Scheduler	Claims PENDING outbox records, publishes to SNS, tracks attempts and retries failures with backoff.
telegramForwarder Lambda	Lambda	Optional SNS subscriber that sends the same message to a Telegram chat.
One evaluation function, three execution paths
The API, replay runner and monitor call the same evaluateTrip(trip, now, observation) pipeline, so replay and live evaluation cannot drift apart.
• Scheduled path (live trips). EventBridge fires every minute; the monitor evaluates due live trips using the real clock.
• Replay path. The replay runner advances the virtual clock independently of the browser. It processes scenario observations at the configured speed, persists each evaluation and stops when the scenario ends or the trip is cancelled.
• Read path. GET /trips/{id} returns the latest persisted evaluation only. Polling affects display freshness, not replay execution.
Alert intent is committed atomically with the corresponding trip-state transition. A separate dispatcher handles external delivery and retries.
Data model
Four on-demand DynamoDB tables hold trip state, observations, alerts/outbox records and timetable data. Access patterns use key lookups and partition queries; no table scans are required.
Table	Partition key	Sort key	Index	TTL	Holds
FogTrips	tripId (UUIDv4)	none	due-index: status + nextEvalAt (top-level attributes)	expiresAt	One trip, alert state, latest evaluation and next scheduled evaluation time
FogObservations	trainKey	observedAt (ISO)	none	ttl	Delay reports for one train on one date
FogAlerts	tripId	ts#seq	delivery-index: deliveryStatus + nextAttemptAt (top-level attributes)	ttl	Alert history and durable notification outbox
FogTimetable	stationDate	schedDep (ISO)	none	none	Sample departures per station and date, for the fallback ranker
Key conventions
• trainKey is <trainNo>#<date> for live feeds, so one poll serves every trip on that train. Replay observations use replay#<tripId>#<trainNo> with a virtual observedAt, so replays never pollute live data.
• stationDate is <stationCode>#<date>, for example CNB#2026-12-21. Each item carries trainNo, name, platform and a string set stopsAfter listing the stations the train still calls at.
• All times are stored as ISO 8601 strings with the +05:30 offset. The risk module converts them to epoch minutes.
Trip item
{
  "tripId": "7b1c0f6e-3c1e-4c61-9a52-0d2e8a8e51aa",
  "status": "ACTIVE",
  "version": 7,
  "nextEvalAt": "2026-12-21T17:51:00+05:30",
  "mode": "replay",
  "scenarioId": "slips_past_threshold",
  "replayStartedAt": "2026-12-21T10:00:00+05:30",
  "replaySpeed": 60,
  "leg1": { "trainNo": "90001", "date": "2026-12-21", "transferStation": "CNB", "schedArr": "2026-12-21T18:40:00+05:30" },
  "leg2": { "trainNo": "90002", "schedDep": "2026-12-21T19:10:00+05:30", "destination": "PRYJ" },
  "preset": "standard",
  "contact": { "email": "demo@example.com" },
  "alertState": "WATCH",
  "pendingState": null,
  "pendingCount": 0,
  "alertSeq": 3,
  "lastAlertAt": "2026-12-21T17:48:00+05:30",
  "lastAlertRisk": 0.67,
  "lastAlertBackupKey": "90004#2026-12-21T19:55",
  "lastEval": { "pMiss": 0.31, "confidence": "MEDIUM", "dataAgeMin": 4 },
  "evalHistory": [ { "t": "2026-12-21T17:46:00+05:30", "delayMin": 14, "pMiss": 0.31, "state": "WATCH" } ],
  "expiresAt": 1797990000
}
nextEvalAt is a top-level ISO timestamp used as the due-index sort key. version is incremented on every state update and is used for optimistic concurrency; alertSeq is a monotonically increasing alert counter. nextEvalAt is a top-level ISO timestamp used by the due-index sort key. evalHistory keeps the last 120 points, about 6 KB, for the UI chart. Both GSIs use top-level attributes; DynamoDB cannot use a nested path such as leg1.schedArr directly as an index key. FogAlerts also exposes deliveryStatus and nextAttemptAt as top-level attributes for the dispatcher’s pending/retry query.
Alert/outbox item
Partition tripId, sort ts#seq. Attributes: alertId (stable UUID), state, pMiss, message, backup (train, departure, platform, P(catch)), deliveryStatus (PENDING, SENDING, SENT, RETRY_WAIT, FAILED), attemptCount, nextAttemptAt, leaseUntil, channels (per-channel result), createdAt and lastError. The alert history UI reads these same records. A dispatcher claims records using conditional updates and a short lease so crashed workers do not leave alerts permanently stuck.
Timetable data
The sample timetable is synthetic and labelled as such in the UI and README. It covers one winter fog corridor, New Delhi to Kanpur Central to Prayagraj Junction, with 8 to 10 departures per hour at the transfer station for the demo window. It also includes scheduled segment runtimes between stations so the arrival estimator can account for the train’s remaining route. A loader script seeds it from JSON files in the repository.
Risk model
The model turns “my train is late” into one number, P(miss): the time we expect the traveller to have, compared with the time they need, with uncertainty that grows when data is old or the train is far away. The first implementation is a closed-form statistical risk model paired with a simple route-aware arrival estimator, not a historically calibrated predictor. The estimator uses the train’s last known station and remaining scheduled segment times to estimate delay at the transfer station before the risk calculation.
Inputs
• A: scheduled arrival of leg 1 at the transfer station. D: scheduled departure of leg 2.
• d̂: estimated delay of leg 1 at the transfer station, in minutes. It is derived from the latest reported delay and a route-aware arrival estimator. e: estimated delay of leg 2, usually 0 when it has not started.
• a: data age, minutes since that report. m: minutes from now until A, never below 0.
• T and σ_T: platform-change time and its spread, from the traveller’s preset plus any station add-on.
• Route context: lastStation and the remaining scheduled segment times to the transfer station. The arrival estimator converts this into d̂, the predicted delay at the transfer station.
Formulas
Expected slack, in minutes. A negative value means we expect a miss.
\mu_S = (D + e) - (A + \hat d + \gamma a) - T
Total uncertainty, in minutes. Each term is independent.
\sigma^2 = \sigma_0^2 + (\alpha m)^2 + (\beta a)^2 + \sigma_T^2 + \sigma_2^2
Probability of missing and of catching the connection, with Φ the standard normal CDF.
P(\text{miss}) = \Phi\left(-\frac{\mu_S}{\sigma}\right), \qquad P(\text{catch}) = 1 - P(\text{miss})
Parameters
Symbol	Meaning	Default	Reasoning
σ_0	Base error of any delay report	3 min	Reports are rounded and lag the train
α	Uncertainty added per minute of horizon	0.08	A train 60 minutes out adds 4.8 min of spread
β	Uncertainty added per minute of data age	0.5	10 silent minutes add 5 min of spread
γ	Assumed delay growth per silent minute	0.2	Fog delays tend to compound, so silence is pessimistic
σ_2	Error on leg 2’s own delay	1 min	Leg 2 is usually not yet running
These defaults are starting assumptions, not fitted values. They live in one config object so they can be tuned in minutes.
Transfer presets
Preset	T (min)	σ_T (min)	For
solo	8	2.5	One fit traveller, light luggage
standard	12	3.5	Default
family	20	5.0	Children, heavy luggage, reduced mobility
Stations can carry an add-on of 0 to 6 minutes for long walks or footbridge changes. Demo values are illustrative until calibrated against real trips.
Confidence and the UNCERTAIN flag
Confidence comes from the data-driven part of the spread, σ_data = sqrt(σ_0² + (αm)² + (βa)²). Below 5 min is HIGH, 5 to 10 is MEDIUM, 10 or more is LOW. Separately, a data age above 10 minutes sets the UNCERTAIN flag, which the alert policy treats as its own reason to speak.
Worked example
Scheduled arrival 18:40, leg 2 departs 19:10, current time 17:50 (m = 50). With the standard preset the scheduled slack is 30 − 12 = 18 minutes.
Case	Delay d	Data age a	Preset	μ_S	σ	P(miss)	State
Nearly on time	5	2	standard	12.6	6.3	0.02	OK
Slipping	14	4	standard	3.2	6.5	0.31	WATCH
Late	20	4	standard	−2.8	6.5	0.67	AT_RISK
Feed goes silent	14	25	standard	−1.0	13.9	0.53	AT_RISK, UNCERTAIN
Same delay, family preset	14	4	family	−4.8	7.4	0.74	AT_RISK
For these worked examples, the route estimator returns the reported delay as the transfer-station estimate. Rows two and four have the same reported delay. Silence alone moves P(miss) from 0.31 to 0.53. Rows two and five differ only in platform-change time, and move it from 0.31 to 0.74. These two comparisons are the core of the demo.
Known limits
• Delays are right-skewed, and a normal distribution is a simplification. The growing σ and the γ drift approximate the heavy tail. A log-normal or Monte Carlo model is a later upgrade.
• When a connection is already expected to be missed (μ_S well below 0), more staleness widens σ and nudges P(miss) back toward 0.5. That is correct: with no news, the train might have recovered. Staleness raises risk whenever the connection is currently expected to be made, which is the case alerts exist for.
• The route-aware estimator is a baseline, not a learned model. It uses lastStation, remaining scheduled segment times and a documented delay-recovery/propagation assumption to estimate d̂ at the transfer station. If route-segment data is unavailable, fall back to reported-delay persistence and expose that fallback in the explanation. Keep arrival estimation separate from uncertainty and connection-risk calculations.
• Until historical outcomes are available, call P(miss) a model-estimated probability. Validate it with Brier score and reliability diagrams; also track arrival-time MAE, false-alert rate and missed-risk rate. Do not describe the values as calibrated until the validation supports that claim.
Alert policy
An alert is sent only when risk has stayed high for two readings, the state has worsened, and the cooldown allows a message. Everything else is shown in the app but not pushed.
[widget]
The UNCERTAIN flag is separate from the four states: it can sit on top of any state from WATCH upward, and it reacts to silence rather than to the score.
Rules
1.  Escalate after two readings. A state is entered only after two consecutive evaluations at or above its threshold. The first reading is stored as pendingState with pendingCount 1.
2.  De-escalate with a margin. A state is left only when P(miss) falls 0.10 below the threshold that entered it. This stops flapping around a line.
3.  Warn earlier when missing is costly. If the best backup departs more than 45 minutes after the original connection, or no backup exists, the AT_RISK line moves from 0.50 to 0.35 and its exit line from 0.40 to 0.25.
4.  Report silence once. When data age exceeds 10 minutes and P(miss) is 0.25 or more, one UNCERTAIN alert says the train’s updates have stopped. It repeats only after a new observation arrives and goes quiet again. If a state alert fires at the same moment, the UNCERTAIN wording is used.
5.  Re-alert only on change. A further alert needs one of: the state worsened, P(miss) rose by more than 0.20 since the last alert, or the recommended backup changed.
6.  Respect a cooldown. At least 5 minutes between messages for one trip, except an escalation to LIKELY_MISSED.
7.  Say when it is over. RECOVERED is sent once when the state returns to OK after any alert.
Decision outline
evaluate(trip, observation, now):
  arrival = predictArrival(trip, observation)       # route-aware ETA and delay at transfer
  r       = risk(trip, arrival, now)                # pMiss, sigma, confidence
  backup  = rank(trip, arrival, now)                # nextService, waitMin
  line    = (backup is null or backup.waitMin > 45) ? 0.35 : 0.50
  state   = stateFor(r.pMiss, line, trip.alertState) # applies exit margins
  state   = confirm(state, trip)                    # two-reading rule via pendingState
  intent  = shouldAlert(state, r, backup, trip, now)
  if intent:
      transactionallyUpdateTripAndCreatePendingOutbox(intent)
  # notificationDispatcher delivers pending outbox records separately
Transactional alert intent and retryable delivery
Concurrent evaluators may observe the same state transition. The trip update and creation of a PENDING alert/outbox record must therefore be committed in one DynamoDB transaction, using a stable alertId and a condition on the expected trip version/alertSeq.
Transaction:
  1. Update FogTrips state, alertSeq and latest evaluation if the expected version still matches.
  2. Put FogAlerts/outbox item with alertId, state=PENDING, payload, createdAt, attemptCount=0 and a uniqueness condition.
Only one concurrent transaction can create that alert intent. Losing evaluators reload the trip and do not create another alert. No external SNS call occurs inside the state-transition transaction.
Fallback ranker
The ranker names the earliest later train that the traveller is at least 80% likely to catch, using the same probability model as the main score. It runs on every evaluation and costs one DynamoDB query.
1.  Query FogTimetable on partition <transferStation>#<date>, sort key from the predicted arrival (A + d̂) to 3 hours later.
2.  Keep departures whose stopsAfter contains the traveller’s destination, and drop the original leg 2 train.
3.  Score each candidate with the risk function. Use the candidate’s own latest delay if an observation exists. Otherwise assume e = 0 and widen σ_2 to 3 minutes, because the train’s status is unknown.
4.  Choose nextService: the earliest candidate with P(catch) of at least 0.80. If none qualifies, choose the candidate with the highest P(catch).
5.  Return up to three backups in departure order, each with its platform, P(catch) and waitMin, the minutes after the original leg 2 departure.
If no candidate exists in the window, nextService is null. The alert message then says there is no later train to the destination in the next 3 hours, and the alert policy treats the backup wait as unbounded, which triggers the earliest warning threshold.
The ranker feeds two things: the backup line in every alert message, and the adaptive threshold that makes the system speak sooner when missing the connection is expensive.
API design
The API has nine JSON endpoints behind one HTTP API. A trip’s UUID acts as its secret link, so the demo needs no sign-up.
Method and path	Purpose	Notes
POST /trips	Create and start a trip	Returns 201 with tripId and the first evaluation
GET /trips/{id}	Latest persisted evaluation	Read-only; replay runner advances the scenario independently
PATCH /trips/{id}	Change preset or stop the trip	Persists the change and requests an immediate evaluation
GET /trips/{id}/alerts	Alert history	Newest first
GET /trips/{id}/timeline	Observations and evaluation history	Feeds the chart
POST /trips/{id}/replay/restart	Restart a replay, optional speed of 1 to 120	Resets replay state and starts a new asynchronous replay run
GET /scenarios	Available scenarios	Id, title, what it demonstrates, expected alerts
GET /corridor	Sample trains and stations for the form	Marked as synthetic data
GET /health	Liveness	Used by the demo pre-flight check
Create request
{
  "leg1": { "trainNo": "90001", "date": "2026-12-21", "transferStation": "CNB", "schedArr": "18:40" },
  "leg2": { "trainNo": "90002", "schedDep": "19:10", "destination": "PRYJ" },
  "preset": "standard",
  "contact": { "email": "demo@example.com" },
  "mode": "replay",
  "scenarioId": "slips_past_threshold",
  "speed": 60
}
Evaluation response
{
  "tripId": "7b1c0f6e-3c1e-4c61-9a52-0d2e8a8e51aa",
  "evaluatedAt": "2026-12-21T17:50:00+05:30",
  "state": "WATCH",
  "uncertain": false,
  "pMiss": 0.31,
  "pCatch": 0.69,
  "confidence": "MEDIUM",
  "inputs": { "delayMin": 14, "dataAgeMin": 4, "minutesToArrival": 50, "preset": "standard", "transferMin": 12 },
  "slack": { "scheduledMin": 18, "expectedMin": 3.2, "sigmaMin": 6.5 },
  "nextService": { "trainNo": "90004", "dep": "19:55", "platform": "3", "pCatch": 0.97, "waitMin": 45 },
  "backups": [ { "trainNo": "90004", "dep": "19:55", "platform": "3", "pCatch": 0.97 } ],
  "explanation": "Train 90001 is 14 min late. 18 min of slack minus the 14 min delay, less a small allowance for data age, leaves about 3 min, with about 6 min of uncertainty.",
  "alert": null
}
explanation is generated from the numbers by a template, never by a language model, so it is always consistent with the score.
Errors and limits
• Errors use { "error": { "code": "...", "message": "..." } } with 400 for validation, 404 for an unknown trip, 429 when throttled.
• Validation rejects an arrival after the departure, a transfer window under 5 minutes or over 6 hours, an unknown station, and an email that fails a basic format check.
• The timeline endpoint returns at most 120 points.
Notifications
Alerts are first recorded durably in FogAlerts as PENDING outbox items. A dispatcher publishes them to SNS, records delivery attempts and retries transient failures. Alerts always appear in the app’s history, even if an external channel fails. SMS is excluded because sending SMS to Indian numbers through SNS requires DLT registration of the sender and message templates, which cannot be completed in a hackathon.
Channel	Mechanism	Role
In-app history	FogAlerts table, shown on the trip page	Always on; the fallback if a channel fails
Email	SNS topic FogModeAlerts, one subscription per trip	Primary external channel
Telegram	telegramForwarder Lambda subscribed to the topic	Instant, demo-friendly, optional
Preventing cross-trip leaks. All trips publish to one topic, so each subscription carries a filter policy on the tripId message attribute. A subscriber only ever receives messages for its own trip. When a trip ends, its subscription is removed.
Consent. SNS email subscriptions need the recipient to click a confirmation link. Unconfirmed addresses receive nothing. For the live demo, the team’s own addresses are confirmed beforehand.
Delivery rules. Alert intent is committed before publishing. The dispatcher claims a PENDING item with a conditional status/lease update, publishes using the stable alertId as an idempotency/deduplication key where the destination supports it, then records SENT or schedules a retry with backoff. A crash after publish but before marking SENT can still cause a duplicate at a non-idempotent destination; exactly-once external delivery is not guaranteed. Exhausted retries move the item to FAILED and raise an operational metric. The Telegram bot token is stored in SSM Parameter Store as a SecureString, and failed forwards go to a dead-letter queue.
Message templates
Every message states the delay, the connection time, the probability in plain percent, and one action. They are built from the evaluation numbers by template.
State	Example message
AT_RISK	Train 90001 is 20 min late. Your 19:10 connection at Kanpur Central is about 67% likely to be missed. Best backup: 19:55, platform 3, about 97% catchable.
LIKELY_MISSED	Your 19:10 connection is very likely missed (92%). Take the 19:55 from platform 3.
UNCERTAIN	No update from train 90001 for 25 min. It was last 14 min late, so your connection is about 53% at risk and getting less certain. Backup: 19:55, platform 3.
RECOVERED	Train 90001 has caught up. Your 19:10 connection is now about 8% at risk. No action needed.
RECOVERED is sent only if an earlier alert for the same trip went out. A trip that never alerted never sends an all-clear.
Demo and replay
Every demo runs from recorded scenarios replayed on a virtual clock, so judging does not depend on any live data source. The replay uses the same code path as a live trip, so what the judges see is the real pipeline fed with simulated input.
How replay works
• A scenario is a JSON file: id, title, virtualStart, and a list of { t, delayMin, lastStation } reports. A silent feed is the absence of reports after some time.
• The virtual clock is virtualStart + (workerNow − replayStartedAt) × speed. At 60x, one real minute is one virtual hour.
• The replay runner processes due scenario events, writes observations with virtual observedAt values and invokes the shared evaluation pipeline. It persists progress/checkpoints so an interrupted run can resume or be safely restarted.
• The runner has a bounded execution strategy: process a limited time/event batch, persist its checkpoint and enqueue/continue the next batch if the scenario exceeds one Lambda invocation’s runtime. It must be idempotent when a batch is retried.
• The UI reads persisted progress and shows a permanent “Simulated feed” badge. Closing the browser does not pause the replay.
Scenarios
Scenario	What happens	Expected alerts	Shows
on_time	Delay stays between 0 and 4 min	None	No false alarms
slipping_then_recovers	Delay climbs from 0 to 13 min, then falls to 4	None; WATCH only	Hysteresis: no crying wolf
slips_past_threshold	Delay steps 5, 10, 16, 22, 28 min	One AT_RISK, then one LIKELY_MISSED, each with a backup	Alert timing and the ranker
feed_goes_silent	Last report is 14 min late, then nothing	One UNCERTAIN alert once silence passes 10 min, then at most one AT_RISK escalation	Staleness handling
A fifth case is interactive: while slips_past_threshold runs, switching the preset from standard to family moves P(miss) at once and brings the alert forward. The expected alert counts and times are asserted by golden tests and tuned until they hold.
Three-minute demo script
1.  0:00. One sentence of context: fog makes the first train late, and the real question is when to tell you.
2.  0:20. Create the trip, standard preset, scenario slips_past_threshold at 60x.
3.  0:40. Watch the gauge climb and the “why” panel update with real numbers.
4.  1:20. The alert lands on a phone, by email or Telegram, with the backup train.
5.  1:50. Start feed_goes_silent. The delay figure does not change, but the risk rises and the UNCERTAIN alert fires.
6.  2:20. Switch the preset to family and show the score jump; in the worked example it moves from 0.31 to 0.74.
7.  2:40. One architecture slide: the five AWS services and what each does.
Failure insurance
• Replay needs no external network call, only AWS.
• Email and Telegram subscriptions are confirmed the day before. GET /health is run as a pre-flight check five minutes before.
• A 2-minute screen recording of a clean run is kept as a backup and linked from the README.
• Stretch: npm run local runs the core library and a fake clock without AWS, so the logic can be shown even offline.
Frontend and UX
The app is two screens, built mobile-first at 360 px wide, because the real user is standing on a cold platform with one hand free. It is a React and TypeScript single-page app built with Vite and hosted on Amplify.
Screen 1: create a trip
• Pick leg 1 and leg 2 from the sample corridor. Fields are prefilled, so a demo trip takes three taps.
• Choose the platform-change preset with a one-line description each: “Solo, light bag”, “Standard”, “Family or heavy luggage”.
• Optional email for alerts. Optional scenario picker for simulated trips, with a speed control.
Screen 2: live trip
Area	Content
State banner	One word (OK, WATCH, AT RISK, LIKELY MISSED), a plain sentence, and “updated 4 min ago”
Gauge	P(miss) as a dial from 0 to 100%, with tick marks at 25, 50 and 90, and a confidence chip
Why this number	Three lines: expected slack, the delay, the staleness adjustment, then the uncertainty split into horizon, data age and platform change
Chart	Estimated delay at the transfer station as bars and P(miss) as a line against time, with threshold bands drawn behind
Backup trains	Up to three, each with departure, platform and P(catch); the recommended one is marked
Alert history	Each alert with its time and message
Controls	Preset switch, and for replay trips a speed selector and restart
Design rules
• State is always a word as well as a colour, so it reads without colour vision.
• Alongside every percentage, a plain phrase: “about 3 in 10 chance you miss it”.
• High contrast and type at least 16 px. Honour prefers-reduced-motion by disabling the gauge animation.
• Polling runs every 3 seconds and pauses when the tab is hidden.
• A replay trip always shows a “Simulated feed” badge; the sample timetable is labelled synthetic.
The “Why this number” panel carries the design’s credibility. It shows the same figures the formulas use, so a judge can check one row by hand.
Infra, security, cost and observability
The whole backend deploys from one AWS SAM template with sam build && sam deploy, in the Mumbai region (ap-south-1). Amplify builds the frontend from the repository and receives the API URL as VITE_API_URL.
Permissions, least privilege per function
Function	Allowed
api	Read/write FogTrips and FogAlerts; read FogObservations and FogTimetable; invoke replay runner; no SNS publish permission
monitor	Read/write FogTrips, FogObservations and FogAlerts; read FogTimetable; no direct SNS publish permission
replayRunner	Read/write FogTrips, FogObservations and FogAlerts for replay state, observations and transactional alert intents
notificationDispatcher	Read/update FogAlerts outbox; sns:Publish on the one topic
Scheduling. EventBridge Scheduler invokes monitor at rate(1 minute) and notificationDispatcher on a short interval (for example every minute). Replay runner is invoked asynchronously by the API and continues/checkpoints independently of browser requests. The due-index query uses top-level status and nextEvalAt attributes.
Security
• Trip IDs are random UUIDv4 values and act as unguessable links. There are no accounts, which is a stated limit of the demo.
• CORS allows only the Amplify domain. The API stage is throttled to 10 requests per second with a burst of 20.
• Request bodies are validated with a schema library before any logic runs.
• Email addresses live only on the trip item and expire with it: expiresAt is set 48 hours after the trip ends.
• No secrets in the repository. DynamoDB encryption at rest is on by default. Log retention is 14 days.
Cost. All services are pay-per-use. The monitor makes about 43,000 invocations a month, which sits inside Lambda’s free tier, and SNS email is free for the first 1,000 deliveries a month. We expect the demo to cost a few dollars at most; check the AWS pricing calculator before deploying.
Observability
• Each evaluation writes one structured JSON log line with the inputs, arrival estimate, μ_S, σ, P(miss), resulting state and reason an alert was or was not created, for example suppressed: cooldown or suppressed: awaiting second reading.
• Metrics through CloudWatch embedded format: Evaluations, StaleEvaluations, AlertsClaimed, AlertsSent, AlertsFailed, EvalLatencyMs.
• Alarms on monitor errors and on dead-letter queue depth. X-Ray tracing is enabled.
The decision log doubles as a demo asset: it can answer “why didn’t it alert yet?” with a log line.
Testing strategy
Because fog-core is pure code, almost all verification runs offline in seconds with Vitest, and the target is at least 95% line coverage on it. Tests run in GitHub Actions on every push, with the badge in the README.
Layer	What is checked	Pass condition
Risk, examples	The five worked-example rows	P(miss) within 0.005 of the documented value
Risk, math	The normal CDF against reference values such as Φ(0) = 0.5 and Φ(1.96) = 0.975	Error below 1e-6
Risk, properties	Generated inputs with a property-testing library	P(miss) stays in [0, 1], never NaN, including when m = 0 or a = 0
Policy, sequences	Table-driven series of P(miss) values and the states and messages they must produce	Matches expected exactly
Ranker	Fixture timetable: earliest at 80% or more, fallback to the maximum, empty window	Correct train and null case
Concurrency	20 parallel alert-transition transactions on one trip against DynamoDB Local	Exactly one alert/outbox item is created for the transition
Golden scenarios	Each scenario at full speed with a fake clock	Alert count and virtual times match the expected file
API contract	Validation errors, 404, response shape	Matches schema
Post-deploy smoke	Script starts a replay at 120x, does not poll the browser and waits	Replay advances and an alert outbox item is created independently of GET polling
Properties asserted on the risk function
• P(miss) does not decrease as the reported delay grows.
• P(miss) does not increase as the scheduled slack grows.
• P(miss) does not decrease as the platform-change time grows.
• When μ_S is above 0, P(miss) does not decrease as data age grows.
Policy cases that must pass
• A series oscillating between 0.45 and 0.55 sends at most one alert.
• A single reading above 0.5 sandwiched between low readings sends none.
• A sustained rise sends one AT_RISK, then one LIKELY_MISSED, and nothing else.
• A recovery sends RECOVERED only if an alert went out earlier.
• Two alerts for one trip never arrive closer together than the cooldown, except an escalation to LIKELY_MISSED.
Build plan
The minimum winning cut is phases 0 to 4 plus a reduced phase 5, about 14 focused hours; everything after that is polish that can be dropped in reverse order. Effort figures are estimates for one developer and assume the API contract in this document is followed.
Phase	Deliverable	Effort (h)	Done when
0. Skeleton	Repo, SAM template with four tables, topic, schedules and worker functions, CI, empty Amplify page	1.5	sam deploy works and GET /health returns 200
1. Risk core	risk.ts, config object, normal CDF, tests for the five worked rows and properties	2	Tests pass; P(miss) matches the worked example
2. Policy and ranker	State machine, hysteresis, cooldown, transactional alert/outbox creation, fallback ranker and tests	3	Policy sequences and the 20-way transaction test pass
3. Replay	ReplayAdapter, asynchronous replay runner/checkpointing, four scenario files, timetable seed, golden tests	2.5	Each scenario produces expected alerts without browser polling
4. API and monitor	Endpoints, shared evaluateTrip wiring, monitor, outbox dispatcher and observations writes	3	A scenario run on AWS produces a retryable alert and email
5. Frontend	Create screen, live screen with gauge, why panel, backups, alert history; chart last	4 (2 for the reduced cut)	A judge can run the demo script unaided
6. Notification polish	Per-trip filter policy and message templates; Telegram forwarder	1 (+1 for Telegram)	Alert arrives on a phone within 5 seconds
7. Demo hardening	Pre-flight script, backup recording, README, architecture image, write-up	1.5	Clean run recorded and submission checklist complete
Phases 2 and 3 can run in parallel, and phase 5 can start against mock JSON as soon as the response shape is fixed.
Suggested split for two people
• Person A: phases 0 to 4 and 6, the backend and the decision logic.
• Person B: phase 5 against mock responses, then phase 7. The two meet on the JSON in the API section.
A solo builder follows the order above and keeps phase 5 to a thin page until phase 4 works.
Cut order when time runs short
1.  Telegram forwarder.
2.  The chart on the live screen (keep the gauge and the why panel).
3.  Local no-AWS mode and station add-ons.
4.  The RECOVERED message.
5. Never cut: staleness handling, the preset switch, hysteresis, transactional outbox creation and replay.
Stretch ideas, only after the cut line
• Onward-booking nudge: an optional label and time on the trip, such as a cab pickup, added to the alert text when the connection is at risk. It borrows an idea from the Cutoff README, built from scratch.
• A LiveAdapter behind the existing interface, if a stable source is confirmed.
• Learning per-station platform-change times from completed trips.
Risks, open questions and roadmap
The largest risk is the lack of a dependable live data source, and the design answers it by making replay the default and labelling it honestly. Risks are listed from most to least damaging.
Risk	Mitigation
No official, stable live train-status API is available to rely on during judging	Replay is the default and is badged “Simulated feed”. LiveAdapter sits behind the same interface as a stretch. Confirm with the organisers whether simulated input is acceptable
The parameters α, β, γ and the preset times are assumptions, not fitted values	One config object, documented as assumptions, covered by golden tests. State this in the write-up rather than implying calibration
AWS, network or email failure on judging day	Backup recording, pre-flight GET /health, in-app alert history always on, optional local mode
Duplicate or lost alerts under concurrent evaluations	Conditional-write claim, 20-way concurrency test, retry of FAILED deliveries up to 3 times
Judges read the system as “just a delay threshold”	Open the demo with the probability framing; show the staleness and preset comparisons; keep the “Why this number” panel on screen
SNS email confirmation or spam-folder friction	Confirm subscriptions the day before; Telegram as a second channel; in-app history as the floor
A new AWS account has a low Lambda concurrency quota and rejects reserved concurrency	Check quotas in phase 0; drop the reservation, since the conditional write already makes overlap safe
Time overrun	Follow the cut order in the build plan
Overlap with Cutoff is noticed	Position on monitoring and alerting, which its README lists as roadmap work
Open questions
• What is the deadline, and how many people are building? This decides the work split.
• Do the rules require real data, and how are entries scored? The weighting changes how much time goes to the UI.
• Is the synthetic New Delhi to Kanpur Central to Prayagraj corridor acceptable for the demo, or should it use another route?
• Which AWS account and region will be used, and is a Telegram channel wanted?
• Is TypeScript on Node.js the agreed language? This design assumes it, matching the existing riskEngine.js draft.
Roadmap beyond the hackathon
• A live feed integration with its own reliability scoring.
• Platform-change times learned from completed trips.
• A skewed delay model (log-normal or Monte Carlo) in place of the normal approximation.
• Trips with more than two legs, push notifications and accounts.
Submission checklist
The submission should let a judge understand the idea in 20 seconds and verify it in 3 minutes. A proposed README opening line: “Your first train is 20 minutes late. Your connection is 67% likely to be missed. Here is the 19:55.”
[ ] README opens with that concrete moment, then the demo link and the video link
[ ] Hosted demo URL works with no sign-up, tested on a phone in a private window
[ ] 2-minute video of a clean run, including the alert arriving on a phone
[ ] Architecture diagram exported as an image and placed in the README
[ ] “How we use AWS” table: each service and its job in one line
[ ] Short write-up of 400 words or fewer: problem, probabilistic approach, answers to the brief’s two hard parts, limits
[ ] Honesty section: simulated feed, synthetic timetable, assumed parameters, no live data
[ ] Test results and CI badge, with the coverage figure for fog-core
[ ] AI-assistance and third-party credits, if the hackathon rules ask for them
[ ] LICENSE file added; repository scanned for secrets, including history
[ ] Pre-flight done: SNS subscriptions confirmed, GET /health green, backup recording saved offline