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
      <div className="card">
        <p style={{ marginTop: 0, fontSize: 17 }}>
          Your Rajdhani is 18 minutes late. Your connection is 68% likely to be missed. Here is the 00:20 Lichchhavi
          Express.
        </p>
        <p className="muted small" style={{ marginBottom: 0 }}>
          Built on published NDLS → CNB → PRYJ Indian Railways reference schedules (platform numbers illustrative) with
          recorded winter-fog replay scenarios and an optional pluggable live feed adapter. No sign-up required.
        </p>
      </div>

      {error && (
        <div className="error-box" role="alert">
          {error}
        </div>
      )}

      <div className="card">
        <h2 className="card-title">1. Pick connection (published NDLS–CNB–PRYJ schedule)</h2>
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
          Tip: adjust arrival/departure times above to test tight vs. generous transfer windows.
        </p>
      </div>

      <div className="card">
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
              <strong>{opt.label}</strong>
              <span>{opt.subtitle}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="card">
        <h2 className="card-title">3. Feed source & optional alerts</h2>
        <div className="grid-2" style={{ marginBottom: 12 }}>
          <button
            type="button"
            className={`preset-btn ${mode === 'replay' ? 'active' : ''}`}
            onClick={() => setMode('replay')}
          >
            <strong>Simulated replay</strong>
            <span>Recommended for demo (deterministic)</span>
          </button>
          <button
            type="button"
            className={`preset-btn ${mode === 'live' ? 'active' : ''}`}
            onClick={() => setMode('live')}
          >
            <strong>Live feed (LiveAdapter)</strong>
            <span>{liveFeedConfigured ? 'API configured' : 'No upstream key — tests UNCERTAIN silence'}</span>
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

        <div className="field" style={{ marginBottom: 0 }}>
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
            AWS SNS will send one confirmation link first — click it to receive emails for this trip only (filtered by{' '}
            <code>tripId</code>).
          </p>
        </div>
      </div>

      <button type="submit" className="btn btn-primary" disabled={submitting || !selectedSample}>
        {submitting ? 'Starting watch…' : 'Start watching connection'}
      </button>
    </form>
  );
}
