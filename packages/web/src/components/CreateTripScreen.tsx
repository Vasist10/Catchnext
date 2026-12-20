import { useEffect, useState, type FormEvent } from 'react';
import { createTrip } from '../api';
import {
  PRESET_OPTIONS,
  formatTimeShort,
  type CorridorData,
  type PresetId,
  type ScenarioSummary,
} from '../types';

interface CreateTripScreenProps {
  corridor: CorridorData | null;
  scenarios: ScenarioSummary[];
  liveFeedConfigured: boolean;
  onCreated: (tripId: string) => void;
}

function minutesBetweenHHMM(arr: string, dep: string): number | null {
  const m1 = arr.match(/^(\d{2}):(\d{2})$/);
  const m2 = dep.match(/^(\d{2}):(\d{2})$/);
  if (!m1 || !m2) return null;
  const t1 = Number(m1[1]) * 60 + Number(m1[2]);
  const t2 = Number(m2[1]) * 60 + Number(m2[2]);
  return t2 - t1;
}

function PresetIcon({ id }: { id: PresetId }) {
  if (id === 'solo') {
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="5" r="2.5" />
        <path d="M9 20l2-6-2-4 5-1 3 4" />
        <path d="M13 14l2 6" />
      </svg>
    );
  }
  if (id === 'standard') {
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="5" r="2.5" />
        <path d="M12 8v7l-3 5" />
        <path d="M12 15l3 5" />
        <path d="M8 11h8" />
      </svg>
    );
  }
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="8" cy="6" r="2" />
      <circle cx="16" cy="8" r="1.8" />
      <path d="M5 19v-5a3 3 0 0 1 6 0v5" />
      <path d="M14 19v-4a2.2 2.2 0 0 1 4.4 0v4" />
    </svg>
  );
}

export function CreateTripScreen({
  corridor,
  scenarios,
  liveFeedConfigured,
  onCreated,
}: CreateTripScreenProps) {
  const defaultSample = corridor?.sampleTrips[0];
  const [sampleIdx, setSampleIdx] = useState(0);
  const [schedArr, setSchedArr] = useState<string>('21:30');
  const [schedDep, setSchedDep] = useState<string>('21:55');
  const [preset, setPreset] = useState<PresetId>('standard');
  const [mode, setMode] = useState<'replay' | 'live'>('replay');
  const [scenarioId, setScenarioId] = useState<string>('slips_past_threshold');
  const [speed, setSpeed] = useState<number>(60);
  const [email, setEmail] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedSample = corridor?.sampleTrips[sampleIdx] ?? defaultSample;
  const selectedScenario = scenarios.find((s) => s.id === scenarioId);
  const selectedPreset = PRESET_OPTIONS.find((p) => p.id === preset)!;
  const windowMin = minutesBetweenHHMM(schedArr, schedDep);
  const cushionMin = windowMin !== null ? windowMin - selectedPreset.minutes : null;

  useEffect(() => {
    if (selectedSample) {
      setSchedArr(formatTimeShort(selectedSample.leg1.schedArr));
      setSchedDep(formatTimeShort(selectedSample.leg2.schedDep));
    }
  }, [selectedSample]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!selectedSample) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await createTrip({
        leg1: {
          trainNo: selectedSample.leg1.trainNo,
          date: selectedSample.leg1.date,
          transferStation: selectedSample.leg1.transferStation,
          schedArr,
        },
        leg2: {
          trainNo: selectedSample.leg2.trainNo,
          schedDep,
          destination: selectedSample.leg2.destination,
        },
        preset,
        contact: email.trim() ? { email: email.trim() } : undefined,
        mode,
        scenarioId: mode === 'replay' ? scenarioId : undefined,
        speed: mode === 'replay' ? speed : undefined,
      });
      onCreated(res.tripId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create trip');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <section className="photo-hero">
        <img
          src="/images/hero-fog-train.jpg"
          alt="Indian Railways express train arriving through golden winter fog"
          className="photo-hero-img"
        />
        <div className="photo-hero-scrim" aria-hidden="true" />
        <div className="photo-hero-mist" aria-hidden="true" />

        <div className="photo-hero-content">
          <div className="departure-ticker">
            <span className="ticker-tag">WINTER FOG</span>
            <span>
              {selectedSample?.leg1.trainNo ?? '12302'} → {selectedSample?.leg2.trainNo ?? '12310'}
            </span>
            <span>
              {selectedSample?.leg1.transferStation ?? 'CNB'} {schedArr} / {schedDep}
            </span>
          </div>

          <h2 className="hero-headline">
            Know if you’ll <span className="text-brass">catch your next train</span> before the fog thickens.
          </h2>
          <p className="hero-sub">
            Published NDLS → CNB → PRYJ reference schedules (platforms illustrative) with probabilistic risk scoring
            and automatic backup train ranking. No sign-up needed.
          </p>
        </div>
      </section>

      {error && (
        <div className="error-box" role="alert">
          {error}
        </div>
      )}

      <div className="create-grid">
        <div className="create-col">
          <div className="card">
            <div className="corridor-header">
              <h2 className="card-title" style={{ margin: 0 }}>
                1. Pick connection
              </h2>
              {cushionMin !== null && (
                <span
                  className="badge"
                  style={{
                    borderColor:
                      windowMin! < 5
                        ? '#e03c52'
                        : cushionMin < 5
                          ? '#e05d32'
                          : cushionMin < 15
                            ? '#d99b26'
                            : '#2c9b6f',
                    color:
                      windowMin! < 5
                        ? '#ff9eaa'
                        : cushionMin < 5
                          ? '#ffac8a'
                          : cushionMin < 15
                            ? '#ffd678'
                            : '#7be8bc',
                  }}
                >
                  {windowMin! < 5
                    ? 'Window < 5 min'
                    : `${windowMin}m window · ${cushionMin >= 0 ? `${cushionMin}m cushion` : `${Math.abs(cushionMin)}m short`}`}
                </span>
              )}
            </div>

            <div className="field">
              <label htmlFor="sample-trip">Quick train pair</label>
              <select
                id="sample-trip"
                className="select"
                value={sampleIdx}
                onChange={(e) => setSampleIdx(Number(e.target.value))}
              >
                {(corridor?.sampleTrips ?? []).map((st, idx) => (
                  <option key={st.label} value={idx}>
                    {st.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid-2">
              <div className="field" style={{ marginBottom: 6 }}>
                <label htmlFor="sched-arr">
                  Leg 1 arrival ({selectedSample?.leg1.trainNo ?? '—'} at {selectedSample?.leg1.transferStation ?? 'CNB'})
                </label>
                <input
                  id="sched-arr"
                  type="time"
                  className="input"
                  value={schedArr}
                  onChange={(e) => setSchedArr(e.target.value)}
                  required
                />
              </div>
              <div className="field" style={{ marginBottom: 6 }}>
                <label htmlFor="sched-dep">
                  Leg 2 departure ({selectedSample?.leg2.trainNo ?? '—'} to {selectedSample?.leg2.destination ?? 'PRYJ'})
                </label>
                <input
                  id="sched-dep"
                  type="time"
                  className="input"
                  value={schedDep}
                  onChange={(e) => setSchedDep(e.target.value)}
                  required
                />
              </div>
            </div>
            <p className="muted small" style={{ margin: 0 }}>
              Tweak arrival/departure times above to preview how your cushion changes live.
            </p>
          </div>

          <div className="card card-stagger-2">
            <h2 className="card-title">2. How much time to change platforms?</h2>
            <div className="preset-grid" role="radiogroup" aria-label="Platform change preset">
              {PRESET_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`preset-btn ${preset === opt.id ? 'active' : ''}`}
                  onClick={() => setPreset(opt.id)}
                  aria-pressed={preset === opt.id}
                >
                  <div className="preset-icon">
                    <PresetIcon id={opt.id} />
                  </div>
                  <strong>{opt.label}</strong>
                  <span>{opt.subtitle}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="create-col">
          <div className="card card-stagger-3">
            <h2 className="card-title">3. Feed source & optional alerts</h2>
            <div className="grid-2" style={{ marginBottom: 12 }}>
              <button
                type="button"
                className={`preset-btn ${mode === 'replay' ? 'active' : ''}`}
                onClick={() => setMode('replay')}
              >
                <strong>Simulated replay</strong>
                <span>Fast deterministic demo</span>
              </button>
              <button
                type="button"
                className={`preset-btn ${mode === 'live' ? 'active' : ''}`}
                onClick={() => setMode('live')}
              >
                <strong>Live feed (LiveAdapter)</strong>
                <span>{liveFeedConfigured ? 'API configured' : 'Demonstrates UNCERTAIN silence'}</span>
              </button>
            </div>

            {mode === 'replay' ? (
              <>
                <div className="grid-2">
                  <div className="field">
                    <label htmlFor="scenario">Scenario (simulated delay feed)</label>
                    <select
                      id="scenario"
                      className="select"
                      value={scenarioId}
                      onChange={(e) => setScenarioId(e.target.value)}
                    >
                      {scenarios.map((sc) => (
                        <option key={sc.id} value={sc.id}>
                          {sc.title}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="field">
                    <label htmlFor="speed">Replay speed</label>
                    <select
                      id="speed"
                      className="select"
                      value={speed}
                      onChange={(e) => setSpeed(Number(e.target.value))}
                    >
                      <option value={30}>30× (slower)</option>
                      <option value={60}>60× (1 min = 1 hr)</option>
                      <option value={120}>120× (fast demo)</option>
                    </select>
                  </div>
                </div>

                {selectedScenario && (
                  <p className="muted small" style={{ marginTop: 0 }}>
                    <strong>Demonstrates:</strong> {selectedScenario.demonstrates}. {selectedScenario.description}
                  </p>
                )}
              </>
            ) : (
              <p className="muted small" style={{ marginTop: 0 }}>
                {liveFeedConfigured
                  ? 'EventBridge Scheduler polls the configured rail API every minute via LiveAdapter.'
                  : 'No LIVE_RAIL_API_URL is set on this stack yet. Live trips still run on EventBridge Scheduler and demonstrate how Fog Mode handles missing updates via UNCERTAIN.'}
              </p>
            )}

            <div className="field">
              <label htmlFor="email">Optional email for SNS alerts</label>
              <input
                id="email"
                type="email"
                className="input"
                placeholder="you@example.com (optional)"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <p className="muted small" style={{ margin: '6px 0 0' }}>
                AWS SNS sends one confirmation link first — click it to receive alerts for this trip only.
              </p>
            </div>

            <button type="submit" className="btn btn-primary" disabled={submitting || !selectedSample}>
              {submitting ? 'Starting watch…' : 'Start watching connection →'}
            </button>
          </div>

          <div className="card card-stagger-4 how-card">
            <h2 className="card-title">How Catchnext protects your connection</h2>
            <div className="feature-list">
              <div className="feature-row">
                <span className="feature-num mono">01</span>
                <div>
                  <strong>Never trusts silence</strong>
                  <span className="muted small">If updates pause &gt;10 min, uncertainty widens and triggers UNCERTAIN.</span>
                </div>
              </div>
              <div className="feature-row">
                <span className="feature-num mono">02</span>
                <div>
                  <strong>No crying wolf</strong>
                  <span className="muted small">Two consecutive bad readings + hysteresis stop alert flapping.</span>
                </div>
              </div>
              <div className="feature-row">
                <span className="feature-num mono">03</span>
                <div>
                  <strong>Always names a backup</strong>
                  <span className="muted small">Ranks later trains on NDLS–CNB–PRYJ using the exact same risk model.</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </form>
  );
}
