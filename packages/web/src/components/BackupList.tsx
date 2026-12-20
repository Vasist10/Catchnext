import type { BackupOption } from '../types';

interface BackupListProps {
  nextService: BackupOption | null;
  backups: BackupOption[];
}

export function BackupList({ nextService, backups }: BackupListProps) {
  return (
    <section className="card" aria-labelledby="backups-title">
      <h2 id="backups-title" className="card-title">
        Backup trains (synthetic timetable)
      </h2>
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
                  <span>Platform {b.platform}</span>
                  {isBest && <span className="badge" style={{ borderColor: '#1e6b4f', color: '#7ef2be' }}>Recommended</span>}
                </div>
                <div className="muted small">
                  Train {b.trainNo}
                  {b.name ? ` · ${b.name}` : ''} · +{b.waitMin} min vs original
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <strong style={{ fontSize: 18 }}>{Math.round(b.pCatch * 100)}%</strong>
                <div className="muted small">catchable</div>
              </div>
            </div>
          );
        })
      )}
    </section>
  );
}
