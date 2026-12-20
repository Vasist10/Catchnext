import { formatPlainRisk, type ConfidenceLevel } from '../types';

interface RiskGaugeProps {
  pMiss: number;
  confidence: ConfidenceLevel;
  uncertain: boolean;
}

const CX = 120;
const CY = 126;
const R = 90;

function polar(pct: number, radius = R) {
  const angleDeg = 180 - pct * 180;
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: CX + radius * Math.cos(rad),
    y: CY - radius * Math.sin(rad),
  };
}

function arcPath(startPct: number, endPct: number): string {
  const s = polar(startPct);
  const e = polar(endPct);
  return `M ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${R} ${R} 0 0 1 ${e.x.toFixed(2)} ${e.y.toFixed(2)}`;
}

function riskColor(p: number): string {
  if (p >= 0.9) return '#f87171';
  if (p >= 0.5) return '#fb923c';
  if (p >= 0.25) return '#fbbf24';
  return '#34d399';
}

export function RiskGauge({ pMiss, confidence, uncertain }: RiskGaugeProps) {
  const clamped = Math.max(0, Math.min(1, pMiss));
  const pct = Math.round(clamped * 100);
  const needleRotation = clamped * 180 - 90;
  const accent = uncertain ? '#a78bfa' : riskColor(clamped);

  return (
    <div className="gauge-wrap" role="region" aria-label={`Connection miss risk ${pct} percent`}>
      <svg viewBox="0 0 240 150" width="260" height="162" aria-hidden="true">
        <defs>
          <linearGradient id="gaugeArcGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#10b981" />
            <stop offset="30%" stopColor="#fbbf24" />
            <stop offset="68%" stopColor="#f97316" />
            <stop offset="100%" stopColor="#ef4444" />
          </linearGradient>
          <filter id="gaugeGlow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Outer halo tick ring */}
        <path
          d={arcPath(0, 1)}
          fill="none"
          stroke="#253447"
          strokeWidth="24"
          strokeLinecap="round"
        />

        {/* Recessed dark track */}
        <path
          d={arcPath(0, 1)}
          fill="none"
          stroke="#0f1722"
          strokeWidth="18"
          strokeLinecap="round"
        />

        {/* Gradient risk arc */}
        <path
          d={arcPath(0, 1)}
          fill="none"
          stroke="url(#gaugeArcGrad)"
          strokeWidth="16"
          strokeLinecap="round"
          opacity="0.32"
        />

        {/* Active filled arc up to pMiss */}
        {clamped > 0.01 && (
          <path
            d={arcPath(0, clamped)}
            fill="none"
            stroke="url(#gaugeArcGrad)"
            strokeWidth="16"
            strokeLinecap="round"
            filter="url(#gaugeGlow)"
          />
        )}

        {/* Tick marks at 25, 50, 90 */}
        {[0.25, 0.5, 0.9].map((tick) => {
          const outer = polar(tick, R + 12);
          const inner = polar(tick, R - 11);
          const label = polar(tick, R + 24);
          return (
            <g key={tick}>
              <line
                x1={inner.x}
                y1={inner.y}
                x2={outer.x}
                y2={outer.y}
                stroke="#e2e8f0"
                strokeWidth="2"
                strokeLinecap="round"
                opacity="0.85"
              />
              <text
                x={label.x}
                y={label.y + 4}
                textAnchor="middle"
                fill="#9fb2c7"
                fontSize="11"
                fontWeight="700"
              >
                {Math.round(tick * 100)}
              </text>
            </g>
          );
        })}

        {/* Tapered needle */}
        <g className="gauge-needle" style={{ transform: `rotate(${needleRotation}deg)` }}>
          <polygon
            points={`${CX - 3.5},${CY} ${CX + 3.5},${CY} ${CX},${CY - R + 12}`}
            fill="#f8fafc"
          />
          <circle cx={CX} cy={CY} r="10" fill="#162130" stroke={accent} strokeWidth="3.5" />
          <circle cx={CX} cy={CY} r="3" fill="#f8fafc" />
        </g>
      </svg>

      <div className="gauge-pct" style={{ color: accent }}>
        {pct}%
      </div>
      <div className="gauge-phrase">{formatPlainRisk(clamped)}</div>

      <div className="badge-row" style={{ justifyContent: 'center' }}>
        <span className="badge">Confidence: {confidence}</span>
        {uncertain && (
          <span className="badge badge-uncertain">
            <span className="live-dot live-dot-uncertain" /> UNCERTAIN · Stale feed
          </span>
        )}
      </div>
    </div>
  );
}
