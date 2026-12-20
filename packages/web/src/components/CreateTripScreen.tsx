import { useState, type FormEvent } from 'react';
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
  onCreated: (tripId: string) => void;
}

export function CreateTripScreen({ corridor, scenarios, onCreated }: CreateTripScreenProps) {
  const defaultSample = corridor?.sampleTrips[0];
  const [sampleIdx, setSampleIdx] = useState(0);
  const [preset, setPreset] = useState<PresetId>('standard');
  const [scenarioId, setScenarioId] = useState<string>('slips_past_threshold');
  const [speed, setSpeed] = useState<number>(60);
  const [email, setEmail] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedSample = corridor?.sampleTrips[sampleIdx] ?? defaultSample;
  const selectedScenario = scenarios.find((s) => s.id === scenarioId);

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
          schedArr: formatTimeShort(selectedSample.leg1.schedArr),
        },
        leg2: {
          trainNo: selectedSample.leg2.trainNo,
          schedDep: formatTimeShort(selectedSample.leg2.schedDep),
          destination: selectedSample.leg2.destination,
        },
        preset,
        contact: email.trim() ? { email: email.trim() } : undefined,
        mode: 'replay',
        scenarioId,
        speed,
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
          Your first train is 20 minutes late. Your connection is 67% likely to be missed. Here is the 19:55.
        </p>
        <p className="muted small" style={{ marginBottom: 0 }}>
          Probabilities are model-estimated from a synthetic winter fog corridor (NDLS → CNB → PRYJ) and recorded
          replay scenarios. No sign-up required.
        </p>
      </div>

      {error && (
        <div className="error-box" role="alert">
          {error}
        </div>
      )}

      <div className="card">
        <h2 className="card-title">1. Pick connection (synthetic corridor)</h2>
        <div className="field">
          <label htmlFor="sample-trip">Trip legs</label>
          <select
            id="sample-trip"
            className="select"
            value={sampleIdx}
            onChange={(e) => setSampleIdx(Number(e.target.value))}
          >
            {(corridor?.sampleTrips ?? []).map((st, idx) => (
              <option key={st.label} value={idx}>
                {st.label} ({formatTimeShort(st.leg1.schedArr)} → {formatTimeShort(st.leg2.schedDep)})
              </option>
            ))}
          </select>
        </div>

        {selectedSample && (
          <div className="grid-2 small muted">
            <div>
              <strong>Leg 1:</strong> Train {selectedSample.leg1.trainNo} arrives{' '}
              {selectedSample.leg1.transferStation} at {formatTimeShort(selectedSample.leg1.schedArr)}
            </div>
            <div>
              <strong>Leg 2:</strong> Train {selectedSample.leg2.trainNo} departs{' '}
              {selectedSample.leg1.transferStation} at {formatTimeShort(selectedSample.leg2.schedDep)} →{' '}
              {selectedSample.leg2.destination}
            </div>
          </div>
        )}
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
        <h2 className="card-title">3. Replay scenario & optional email</h2>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="scenario">Scenario (simulated feed)</label>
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
        </div>
      </div>

      <button type="submit" className="btn btn-primary" disabled={submitting || !selectedSample}>
        {submitting ? 'Starting watch…' : 'Start watching connection'}
      </button>
    </form>
  );
}
