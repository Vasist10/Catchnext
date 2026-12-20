import type { AlertState } from '../types';

interface RouteCorridorMapProps {
  trainNo: string;
  lastStation: string | null;
  transferStation: string;
  destination: string;
  delayMin: number;
  state: AlertState;
  uncertain: boolean;
}

const DEFAULT_STATIONS = [
  { code: 'NDLS', label: 'New Delhi' },
  { code: 'GZB', label: 'Ghaziabad' },
  { code: 'ALJN', label: 'Aligarh' },
  { code: 'TDL', label: 'Tundla' },
  { code: 'ETW', label: 'Etawah' },
  { code: 'CNB', label: 'Kanpur' },
  { code: 'FTP', label: 'Fatehpur' },
  { code: 'PRYJ', label: 'Prayagraj' },
];

const STATE_COLOR: Record<AlertState, string> = {
  OK: '#34d399',
  WATCH: '#fbbf24',
  AT_RISK: '#fb923c',
  LIKELY_MISSED: '#f87171',
};

export function RouteCorridorMap({
  trainNo,
  lastStation,
  transferStation,
  destination,
  delayMin,
  state,
  uncertain,
}: RouteCorridorMapProps) {
  const accent = uncertain ? '#a78bfa' : STATE_COLOR[state];
  const stations = DEFAULT_STATIONS;
  const transferIdx = Math.max(
    1,
    stations.findIndex((s) => s.code === transferStation)
  );
  const destIdx = Math.max(
    transferIdx + 1,
    stations.findIndex((s) => s.code === destination)
  );
  const currentIdx = lastStation
    ? Math.max(0, stations.findIndex((s) => s.code === lastStation))
    : Math.max(0, transferIdx - 1);

  const width = 640;
  const height = 108;
  const padX = 36;
  const trackY = 58;
  const stepX = (width - padX * 2) / (stations.length - 1);
  const xAt = (i: number) => padX + i * stepX;

  return (
    <section className="card corridor-card" aria-label="Live corridor map">
      <div className="corridor-header">
        <h2 className="card-title" style={{ margin: 0 }}>
          Corridor tracker · Train {trainNo}
        </h2>
        <span className="delay-pill" style={{ borderColor: accent, color: accent }}>
          {delayMin > 0 ? `+${Math.round(delayMin)} min late` : 'On time'}
          {lastStation ? ` · at ${lastStation}` : ''}
        </span>
      </div>

      <div className="corridor-svg-wrap">
        <svg viewBox={`0 0 ${width} ${height}`} width="100%" height="auto" role="img">
          <defs>
            <linearGradient id="trackDoneGrad" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#38bdf8" />
              <stop offset="100%" stopColor={accent} />
            </linearGradient>
            <filter id="nodeGlow" x="-60%" y="-60%" width="220%" height="220%">
              <feGaussianBlur stdDeviation="3.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Base track */}
          <line
            x1={xAt(0)}
            y1={trackY}
            x2={xAt(stations.length - 1)}
            y2={trackY}
            stroke="#2c3b4c"
            strokeWidth="5"
            strokeLinecap="round"
          />

          {/* Leg 2 dashed onward line */}
          <line
            x1={xAt(transferIdx)}
            y1={trackY}
            x2={xAt(destIdx)}
            y2={trackY}
            stroke="#38bdf8"
            strokeOpacity="0.45"
            strokeWidth="4"
            strokeDasharray="6 7"
            strokeLinecap="round"
          />

          {/* Traveled Leg 1 progress */}
          <line
            x1={xAt(0)}
            y1={trackY}
            x2={xAt(currentIdx)}
            y2={trackY}
            stroke="url(#trackDoneGrad)"
            strokeWidth="5"
            strokeLinecap="round"
          />

          {/* Station dots & labels */}
          {stations.map((st, idx) => {
            const x = xAt(idx);
            const isTransfer = idx === transferIdx;
            const isDest = idx === destIdx;
            const isCurrent = idx === currentIdx;
            const passed = idx < currentIdx;

            return (
              <g key={st.code}>
                {isTransfer && (
                  <circle
                    cx={x}
                    cy={trackY}
                    r="12"
                    fill="#0e1824"
                    stroke="#38bdf8"
                    strokeWidth="2"
                    strokeDasharray="3 2"
                  />
                )}

                {isCurrent && (
                  <circle
                    className="pulse-ring"
                    cx={x}
                    cy={trackY}
                    r="13"
                    fill={accent}
                    fillOpacity="0.22"
                    stroke={accent}
                    strokeWidth="2"
                  />
                )}

                <circle
                  cx={x}
                  cy={trackY}
                  r={isCurrent ? 7 : isTransfer || isDest ? 6 : 4.2}
                  fill={isCurrent ? accent : passed ? '#38bdf8' : isTransfer ? '#0e1824' : '#1e2a37'}
                  stroke={isCurrent ? '#f8fafc' : isTransfer || isDest ? '#38bdf8' : '#4a6078'}
                  strokeWidth={isCurrent ? 2.5 : 1.8}
                  filter={isCurrent ? 'url(#nodeGlow)' : undefined}
                />

                {isCurrent && (
                  <g transform={`translate(${x}, ${trackY - 26})`}>
                    <rect
                      x="-26"
                      y="-13"
                      width="52"
                      height="20"
                      rx="10"
                      fill={accent}
                    />
                    <text
                      x="0"
                      y="1"
                      textAnchor="middle"
                      fill="#06121b"
                      fontSize="10.5"
                      fontWeight="800"
                    >
                      {delayMin > 0 ? `+${Math.round(delayMin)}m` : 'LIVE'}
                    </text>
                  </g>
                )}

                <text
                  x={x}
                  y={trackY + 26}
                  textAnchor="middle"
                  fill={isCurrent || isTransfer || isDest ? '#f1f5f9' : '#94a3b8'}
                  fontSize="11"
                  fontWeight={isCurrent || isTransfer || isDest ? '800' : '600'}
                >
                  {st.code}
                </text>
                <text
                  x={x}
                  y={trackY + 40}
                  textAnchor="middle"
                  fill="#6e8299"
                  fontSize="9.5"
                >
                  {isTransfer ? 'Transfer' : isDest ? 'Dest' : st.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </section>
  );
}
