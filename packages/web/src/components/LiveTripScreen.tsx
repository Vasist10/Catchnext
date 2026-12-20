import { useCallback, useEffect, useState } from 'react';
import { fetchAlerts, fetchTimeline, fetchTrip, restartReplay, updateTripPreset } from '../api';
import {
  PRESET_OPTIONS,
  formatTimeShort,
  stateDisplayLabel,
  type AlertItem,
  type HistoryPoint,
  type PresetId,
  type TripResponse,
} from '../types';
import { AlertHistory } from './AlertHistory';
import { BackupList } from './BackupList';
import { ConnectionSlackBar } from './ConnectionSlackBar';
import { RiskChart } from './RiskChart';
import { RiskGauge } from './RiskGauge';
import { RouteCorridorMap } from './RouteCorridorMap';
import { WhyPanel } from './WhyPanel';

interface LiveTripScreenProps {
  tripId: string;
  onBack: () => void;
}

export function LiveTripScreen({ tripId, onBack }: LiveTripScreenProps) {
  const [trip, setTrip] = useState<TripResponse | null>(null);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [speed, setSpeed] = useState<number>(60);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [t, a, tl] = await Promise.all([
        fetchTrip(tripId),
        fetchAlerts(tripId),
        fetchTimeline(tripId),
      ]);
      setTrip(t);
      setAlerts(a);
      setHistory(tl.history);
      if (t.replaySpeed) setSpeed(t.replaySpeed);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load trip');
    }
  }, [tripId]);

  useEffect(() => {
    loadAll();
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        loadAll();
      }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [loadAll]);

  async function handlePresetChange(preset: PresetId) {
    setBusy(true);
    try {
      const updated = await updateTripPreset(tripId, preset);
      setTrip((prev) => (prev ? { ...prev, preset: updated.preset, evaluation: updated.evaluation } : prev));
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to switch preset');
    } finally {
      setBusy(false);
    }
  }

  async function handleRestart() {
    setBusy(true);
    try {
      await restartReplay(tripId, speed);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restart replay');
    } finally {
      setBusy(false);
    }
  }

  const ev = trip?.evaluation;

  return (
    <div data-state={ev?.state ?? 'OK'}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <button type="button" className="link-btn" onClick={onBack}>
          ← New trip
        </button>
        {trip?.mode === 'replay' ? (
          <span className="badge badge-sim">
            <span className="live-dot" /> Simulated feed · {trip.scenarioId}
          </span>
        ) : trip?.mode === 'live' ? (
          <span className="badge badge-sim">
            <span className="live-dot" /> Live mode (LiveAdapter)
          </span>
        ) : null}
      </div>

      {trip?.hasEmail && (
        <div className="card small muted" style={{ padding: '10px 14px' }}>
          Email alerts enabled: confirm the AWS SNS subscription email in your inbox to receive alerts for this trip.
        </div>
      )}

      {error && (
        <div className="error-box" role="alert">
          {error}
        </div>
      )}

      {!trip || !ev ? (
        <div className="card">Loading trip evaluation…</div>
      ) : (
        <>
          <div className={`live-photo-banner state-${ev.state}`} role="status" aria-live="polite">
            <img
              src="/images/corridor-dawn.jpg"
              alt="Railway tracks curving into golden winter fog"
              className="live-photo-banner-img"
            />
            <div className="live-photo-banner-scrim" aria-hidden="true" />
            <div className="live-photo-banner-content">
              <div className="state-banner-head">
                <div className="badge-row">
                  <span className="state-word">{stateDisplayLabel(ev.state)}</span>
                  {ev.uncertain && <span className="badge badge-uncertain">UNCERTAIN</span>}
                </div>
                <span className="small mono" style={{ color: '#fff4df' }}>
                  updated {Math.round(ev.inputs.dataAgeMin)}m ago · {formatTimeShort(ev.evaluatedAt)}
                </span>
              </div>
              <p className="state-sentence">
                Train <strong className="mono">{trip.leg1.trainNo}</strong> is{' '}
                <strong>{ev.inputs.delayMin.toFixed(0)} min late</strong> for your{' '}
                <strong className="mono">{formatTimeShort(trip.leg2.schedDep)}</strong> connection at{' '}
                <strong>{trip.leg1.transferStation}</strong>.
                {trip.replayCompleted ? ' Replay complete.' : ''}
              </p>
            </div>
          </div>

          <RouteCorridorMap
            leg1TrainNo={trip.leg1.trainNo}
            leg2TrainNo={trip.leg2.trainNo}
            lastStation={ev.inputs.lastStation}
            transferStation={trip.leg1.transferStation}
            destination={trip.leg2.destination}
            schedArrIso={trip.leg1.schedArr}
            schedDepIso={trip.leg2.schedDep}
            delayMin={ev.inputs.delayMin}
            stalenessMin={ev.slack.stalenessAdjustmentMin}
            transferMin={ev.inputs.transferMin}
            preset={ev.inputs.preset}
            expectedSlackMin={ev.slack.expectedMin}
            pMiss={ev.pMiss}
            state={ev.state}
            uncertain={ev.uncertain}
            nextService={ev.nextService}
          />

          <div className="live-grid">
            <div className="live-main">
              <div className="live-top-pair">
                <section className="card gauge-card">
                  <RiskGauge pMiss={ev.pMiss} confidence={ev.confidence} uncertain={ev.uncertain} />
                </section>

                <ConnectionSlackBar
                  schedArrIso={trip.leg1.schedArr}
                  schedDepIso={trip.leg2.schedDep}
                  evaluation={ev}
                />
              </div>

              <RiskChart history={history} />
              <AlertHistory alerts={alerts} />
            </div>

            <aside className="live-side">
              <section className="card">
                <h2 className="card-title">Live controls</h2>
                <div className="preset-grid" role="group" aria-label="Switch platform change preset live">
                  {PRESET_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={busy}
                      className={`preset-btn ${trip.preset === opt.id ? 'active' : ''}`}
                      onClick={() => handlePresetChange(opt.id)}
                    >
                      <strong>{opt.label}</strong>
                      <span>{opt.subtitle}</span>
                    </button>
                  ))}
                </div>

                {trip.mode === 'replay' && (
                  <div className="controls-bar">
                    <select
                      aria-label="Replay speed"
                      className="select"
                      style={{ width: 'auto', minHeight: 40 }}
                      value={speed}
                      onChange={(e) => setSpeed(Number(e.target.value))}
                    >
                      <option value={30}>30×</option>
                      <option value={60}>60×</option>
                      <option value={120}>120×</option>
                    </select>
                    <button type="button" className="btn btn-sm" onClick={handleRestart} disabled={busy}>
                      Restart replay
                    </button>
                    <span className="muted small">
                      Runs server-side even if you close this tab.
                    </span>
                  </div>
                )}
              </section>

              <BackupList nextService={ev.nextService} backups={ev.backups} />
              <WhyPanel evaluation={ev} />
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
