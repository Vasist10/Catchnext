import { useEffect, useState } from 'react';
import { fetchCorridor, fetchScenarios } from './api';
import { CreateTripScreen } from './components/CreateTripScreen';
import { LiveTripScreen } from './components/LiveTripScreen';
import type { CorridorData, ScenarioSummary } from './types';

function readTripIdFromHash(): string | null {
  const hash = window.location.hash;
  const match = hash.match(/^#\/trip\/([^/]+)$/);
  return match ? decodeURIComponent(match[1]!) : null;
}

export default function App() {
  const [tripId, setTripId] = useState<string | null>(() => readTripIdFromHash());
  const [corridor, setCorridor] = useState<CorridorData | null>(null);
  const [scenarios, setScenarios] = useState<ScenarioSummary[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    const onHash = () => setTripId(readTripIdFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    Promise.all([fetchCorridor(), fetchScenarios()])
      .then(([c, s]) => {
        setCorridor(c);
        setScenarios(s);
      })
      .catch((err) => {
        setLoadError(err instanceof Error ? err.message : 'Unable to reach Fog Mode API');
      });
  }, []);

  function navigateToTrip(id: string) {
    window.location.hash = `#/trip/${encodeURIComponent(id)}`;
    setTripId(id);
  }

  function navigateHome() {
    window.location.hash = '';
    setTripId(null);
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            FM
          </div>
          <div>
            <h1 className="brand-title">Fog Mode</h1>
            <p className="brand-sub">Connection risk & backup alerts</p>
          </div>
        </div>
        <span className="badge">Synthetic data</span>
      </header>

      {loadError && !tripId && (
        <div className="error-box" role="alert">
          {loadError}
          {window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1' ? (
            <>
              . Start the local server with <code>npm run local</code>.
            </>
          ) : (
            '. Please check that VITE_API_URL is configured and try refreshing.'
          )}
        </div>
      )}

      {tripId ? (
        <LiveTripScreen tripId={tripId} onBack={navigateHome} />
      ) : (
        <CreateTripScreen corridor={corridor} scenarios={scenarios} onCreated={navigateToTrip} />
      )}
    </div>
  );
}
