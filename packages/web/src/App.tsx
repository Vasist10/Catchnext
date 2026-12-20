import { useEffect, useState } from 'react';
import { fetchCorridor, fetchHealth, fetchScenarios } from './api';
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
  const [liveFeedConfigured, setLiveFeedConfigured] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    const onHash = () => setTripId(readTripIdFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    Promise.all([fetchCorridor(), fetchScenarios(), fetchHealth().catch(() => null)])
      .then(([c, s, h]) => {
        setCorridor(c);
        setScenarios(s);
        setLiveFeedConfigured(Boolean(h?.liveFeedConfigured));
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
            CN
          </div>
          <div>
            <h1 className="brand-title">Fog Mode · Catchnext</h1>
            <p className="brand-sub">Connection risk & backup alerts</p>
          </div>
        </div>
        <span className="badge badge-gold">
          {corridor?.scheduleType === 'published_reference' ? 'Ref. schedule' : 'Synthetic data'}
        </span>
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
        <CreateTripScreen
          corridor={corridor}
          scenarios={scenarios}
          liveFeedConfigured={liveFeedConfigured}
          onCreated={navigateToTrip}
        />
      )}
    </div>
  );
}
