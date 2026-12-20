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
  const height = 216;
  const padL = 40;
  const padR = 40;
  const padT = 18;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxDelay = Math.max(30, ...history.map((h) => h.delayMin));
  const xFor = (i: number) => padL + (i / Math.max(1, history.length - 1)) * plotW;
  const yRisk = (p: number) => padT + (1 - Math.max(0, Math.min(1, p))) * plotH;
  const yDelay = (d: number) => padT + (1 - Math.max(0, d) / maxDelay) * plotH;
  const barW = Math.max(4, Math.min(14, (plotW / history.length) * 0.58));

  const linePoints = history.map((h, i) => `${xFor(i).toFixed(1)},${yRisk(h.pMiss).toFixed(1)}`).join(' ');
  const areaPoints = `${padL},${padT + plotH} ${linePoints} ${xFor(history.length - 1).toFixed(1)},${padT + plotH}`;
  const lastPoint = history[history.length - 1]!;
  const lastX = xFor(history.length - 1);
  const lastY = yRisk(lastPoint.pMiss);

  return (
    <section className="card" aria-label="Delay bars and P(miss) line chart">
      <div className="corridor-header">
        <h2 className="card-title" style={{ margin: 0 }}>
          Risk & delay over time
        </h2>
        <span className="muted small">{history.length} pts</span>
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height="auto" role="img">
        <defs>
          <linearGradient id="riskAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#e8a838" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#e8a838" stopOpacity="0.02" />
          </linearGradient>
          <linearGradient id="delayBarGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#d94a30" stopOpacity="0.72" />
            <stop offset="100%" stopColor="#d94a30" stopOpacity="0.18" />
          </linearGradient>
        </defs>

        {/* Threshold bands behind plot */}
        <rect x={padL} y={yRisk(1)} width={plotW} height={yRisk(0.9) - yRisk(1)} fill="#7f1d1d" opacity="0.26" />
        <rect x={padL} y={yRisk(0.9)} width={plotW} height={yRisk(0.5) - yRisk(0.9)} fill="#7c2d12" opacity="0.24" />
        <rect x={padL} y={yRisk(0.5)} width={plotW} height={yRisk(0.25) - yRisk(0.5)} fill="#713f12" opacity="0.22" />
        <rect x={padL} y={yRisk(0.25)} width={plotW} height={yRisk(0) - yRisk(0.25)} fill="#064e3b" opacity="0.22" />

        {/* Threshold dashed lines */}
        {[
          { level: 0.25, label: 'WATCH' },
          { level: 0.5, label: 'AT RISK' },
          { level: 0.9, label: 'MISSED' },
        ].map(({ level, label }) => (
          <g key={level}>
            <line
              x1={padL}
              y1={yRisk(level)}
              x2={width - padR}
              y2={yRisk(level)}
              stroke="#8a8177"
              strokeDasharray="4 4"
              strokeWidth="1"
              opacity="0.65"
            />
            <text x={padL - 6} y={yRisk(level) + 4} textAnchor="end" fill="#b5aba0" fontSize="10.5">
              {Math.round(level * 100)}%
            </text>
            <text x={padL + 6} y={yRisk(level) - 4} fill="#c4b9ab" fontSize="9" fontWeight="700" opacity="0.82">
              {label}
            </text>
          </g>
        ))}

        {/* Delay bars */}
        {history.map((h, i) => {
          const bh = Math.max(0, padT + plotH - yDelay(h.delayMin));
          return (
            <rect
              key={`${h.t}-${i}`}
              x={xFor(i) - barW / 2}
              y={yDelay(h.delayMin)}
              width={barW}
              height={bh}
              fill="url(#delayBarGrad)"
              rx="2.5"
            />
          );
        })}

        {/* Area fill under P(miss) */}
        <polygon points={areaPoints} fill="url(#riskAreaGrad)" />

        {/* P(miss) line */}
        <polyline
          fill="none"
          stroke="#f8fafc"
          strokeWidth="2.8"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={linePoints}
        />

        {/* Glowing live beacon at latest point */}
        <circle className="pulse-ring" cx={lastX} cy={lastY} r="9" fill="#e8a838" fillOpacity="0.3" />
        <circle cx={lastX} cy={lastY} r="4.5" fill="#fff8ed" stroke="#e8a838" strokeWidth="2.5" />

        {/* Right axis delay labels */}
        <text x={width - padR + 6} y={padT + 8} fill="#ffac8a" fontSize="10.5">
          {Math.round(maxDelay)}m
        </text>
        <text x={width - padR + 6} y={padT + plotH} fill="#ffac8a" fontSize="10.5">
          0m
        </text>

        {/* Time labels */}
        <text x={padL} y={height - 8} fill="#b0becf" fontSize="11">
          {formatTimeShort(history[0]!.t)}
        </text>
        <text x={width - padR} y={height - 8} textAnchor="end" fill="#b0becf" fontSize="11">
          {formatTimeShort(lastPoint.t)}
        </text>
      </svg>

      <div className="muted small" style={{ marginTop: 4 }}>
        Ivory line: P(miss) % · Crimson bars: estimated delay (min) · Bands: 25% WATCH, 50% AT RISK, 90% MISSED
      </div>
    </section>
  );
}
