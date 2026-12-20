import { formatTimeShort, type HistoryPoint } from '../types';

interface RiskChartProps {
  history: HistoryPoint[];
}

export function RiskChart({ history }: RiskChartProps) {
  if (history.length < 2) {
    return (
      <section className="card">
        <h2 className="card-title">Risk & delay over time</h2>
        <p className="muted small" style={{ margin: 0 }}>
          Waiting for more evaluations to draw the timeline chart…
        </p>
      </section>
    );
  }

  const width = 640;
  const height = 200;
  const padL = 38;
  const padR = 38;
  const padT = 16;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxDelay = Math.max(30, ...history.map((h) => h.delayMin));
  const xFor = (i: number) => padL + (i / Math.max(1, history.length - 1)) * plotW;
  const yRisk = (p: number) => padT + (1 - Math.max(0, Math.min(1, p))) * plotH;
  const yDelay = (d: number) => padT + (1 - Math.max(0, d) / maxDelay) * plotH;
  const barW = Math.max(3, Math.min(14, (plotW / history.length) * 0.6));

  const linePoints = history.map((h, i) => `${xFor(i).toFixed(1)},${yRisk(h.pMiss).toFixed(1)}`).join(' ');

  return (
    <section className="card" aria-label="Delay bars and P(miss) line chart">
      <h2 className="card-title">Risk & delay over time</h2>
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height="auto" role="img">
        {/* Threshold bands behind plot */}
        <rect x={padL} y={yRisk(1)} width={plotW} height={yRisk(0.9) - yRisk(1)} fill="#3f131a" opacity="0.5" />
        <rect x={padL} y={yRisk(0.9)} width={plotW} height={yRisk(0.5) - yRisk(0.9)} fill="#3c1f14" opacity="0.45" />
        <rect x={padL} y={yRisk(0.5)} width={plotW} height={yRisk(0.25) - yRisk(0.5)} fill="#36290d" opacity="0.45" />
        <rect x={padL} y={yRisk(0.25)} width={plotW} height={yRisk(0) - yRisk(0.25)} fill="#113227" opacity="0.35" />

        {/* Threshold dashed lines */}
        {[0.25, 0.5, 0.9].map((level) => (
          <g key={level}>
            <line
              x1={padL}
              y1={yRisk(level)}
              x2={width - padR}
              y2={yRisk(level)}
              stroke="#64748b"
              strokeDasharray="4 4"
              strokeWidth="1"
            />
            <text x={padL - 6} y={yRisk(level) + 4} textAnchor="end" fill="#b0becf" fontSize="11">
              {Math.round(level * 100)}%
            </text>
          </g>
        ))}

        {/* Delay bars */}
        {history.map((h, i) => {
          const bh = Math.max(0, height - padB - yDelay(h.delayMin));
          return (
            <rect
              key={`${h.t}-${i}`}
              x={xFor(i) - barW / 2}
              y={yDelay(h.delayMin)}
              width={barW}
              height={bh}
              fill="#38bdf8"
              opacity="0.35"
              rx="2"
            />
          );
        })}

        {/* P(miss) line */}
        <polyline fill="none" stroke="#f8fafc" strokeWidth="2.5" points={linePoints} />

        {/* Right axis delay labels */}
        <text x={width - padR + 6} y={padT + 8} fill="#7dd3fc" fontSize="11">
          {Math.round(maxDelay)}m
        </text>
        <text x={width - padR + 6} y={height - padB} fill="#7dd3fc" fontSize="11">
          0m
        </text>

        {/* Time labels */}
        <text x={padL} y={height - 8} fill="#b0becf" fontSize="11">
          {formatTimeShort(history[0]!.t)}
        </text>
        <text x={width - padR} y={height - 8} textAnchor="end" fill="#b0becf" fontSize="11">
          {formatTimeShort(history[history.length - 1]!.t)}
        </text>
      </svg>
      <div className="muted small" style={{ marginTop: 4 }}>
        White line: P(miss) % · Blue bars: estimated delay (min) · Bands: 25% WATCH, 50% AT RISK, 90% LIKELY MISSED
      </div>
    </section>
  );
}
