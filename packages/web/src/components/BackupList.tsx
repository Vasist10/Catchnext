import type { BackupOption } from '../types';

interface BackupListProps {
  nextService: BackupOption | null;
  backups: BackupOption[];
}

export function BackupList({ nextService, backups }: BackupListProps) {
  return (
    <section className="card card-stagger-3" aria-labelledby="backups-title">
      <div className="backup-photo-header">
        <img
          src="/images/platform-transfer.jpg"
          alt="Warmly lit railway station footbridge in winter mist"
        />
        <div className="backup-photo-scrim" aria-hidden="true" />
        <h2 id="backups-title" className="backup-photo-title">
          Backup departure board (published schedule)
        </h2>
      </div>

      {backups.length === 0 ? (
        <p className="muted small" style={{ margin: 0 }}>
          No later train to your destination was found in the next 3 hours. Alerts escalate earlier when no backup is
          available.
        </p>
      ) : (
        backups.map((b) => {
          const isBest = nextService?.trainNo === b.trainNo && nextService?.schedDep === b.schedDep;
          return (
            <div key={`${b.trainNo}-${b.schedDep}`} className={`backup-item ${isBest ? 'recommended' : ''}`}>
              <div>
                <div className="badge-row">
                  <span className="backup-time">{b.dep}</span>
                  <span className="pf-chip">PF {b.platform}</span>
                  {isBest && (
                    <span className="badge" style={{ borderColor: '#2c9b6f', color: '#7be8bc' }}>
                      Best backup
                    </span>
                  )}
                </div>
                <div className="muted small" style={{ marginTop: 4 }}>
                  <strong className="mono">{b.trainNo}</strong>
                  {b.name ? ` · ${b.name}` : ''} · +{b.waitMin} min vs original
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <strong className="mono" style={{ fontSize: 19, color: isBest ? '#7be8bc' : '#fff6e6' }}>
                  {Math.round(b.pCatch * 100)}%
                </strong>
                <div className="muted small">catchable</div>
              </div>
            </div>
          );
        })
      )}
    </section>
  );
}
