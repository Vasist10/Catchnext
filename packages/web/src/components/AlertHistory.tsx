import { formatTimeShort, type AlertItem } from '../types';

interface AlertHistoryProps {
  alerts: AlertItem[];
}

export function AlertHistory({ alerts }: AlertHistoryProps) {
  return (
    <section className="card" aria-labelledby="alerts-title">
      <h2 id="alerts-title" className="card-title">
        Alert history ({alerts.length})
      </h2>
      {alerts.length === 0 ? (
        <p className="muted small" style={{ margin: 0 }}>
          No alerts sent yet. Fog Mode stays quiet until risk persists for two consecutive readings.
        </p>
      ) : (
        alerts.map((a) => (
          <div key={a.alertId} className="alert-item">
            <div className="alert-meta">
              <div className="badge-row">
                <span className="badge">{a.type.replace('_', ' ')}</span>
                <span className="muted">{formatTimeShort(a.createdAt)}</span>
              </div>
              <span className="muted">
                Delivery: <strong>{a.deliveryStatus}</strong>
              </span>
            </div>
            <div style={{ fontSize: 15 }}>{a.message}</div>
          </div>
        ))
      )}
    </section>
  );
}
