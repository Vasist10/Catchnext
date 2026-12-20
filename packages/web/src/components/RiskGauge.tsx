import { formatPlainRisk, type ConfidenceLevel } from '../types';

interface RiskGaugeProps {
  pMiss: number;
  confidence: ConfidenceLevel;
  uncertain: boolean;
}

const CX = 120;
const CY = 125;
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

export function RiskGauge({ pMiss, confidence, uncertain }: RiskGaugeProps) {
  const clamped = Math.max(0, Math.min(1, pMiss));
  const pct = Math.round(clamped * 100);
  const needleRotation = clamped * 180 - 90;

  return (
    <div className="gauge-wrap" role="region" aria-label={`Connection miss risk ${pct} percent`}>
      <svg viewBox="0 0 240 145" width="240" height="145" aria-hidden="true">
        {/* Colored risk bands */}
        <path d={arcPath(0, 0.25)} fill="none" stroke="#1e6b4f" strokeWidth="18" strokeLinecap="butt" />
        <path d={arcPath(0.25, 0.5)} fill="none" stroke="#9a6e16" strokeWidth="18" strokeLinecap="butt" />
        <path d={arcPath(0.5, 0.9)} fill="none" stroke="#c25525" strokeWidth="18" strokeLinecap="butt" />
        <path d={arcPath(0.9, 1)} fill="none" stroke="#d1384f" strokeWidth="18" strokeLinecap="butt" />

        {/* Tick marks at 25, 50, 90 */}
        {[0.25, 0.5, 0.9].map((tick) => {
          const outer = polar(tick, R + 12);
          const inner = polar(tick, R - 12);
          const label = polar(tick, R + 24);
          return (
            <g key={tick}>
              <line
                x1={inner.x}
                y1={inner.y}
                x2={outer.x}
                y2={outer.y}
                stroke="#f1f5f9"
                strokeWidth="2.5"
              />
              <text
                x={label.x}
                y={label.y + 4}
                textAnchor="middle"
                fill="#b0becf"
                fontSize="11"
                fontWeight="700"
              >
                {Math.round(tick * 100)}
              </text>
            </g>
          );
        })}

        {/* Needle */}
        <g className="gauge-needle" style={{ transform: `rotate(${needleRotation}deg)` }}>
          <line x1={CX} y1={CY} x2={CX} y2={CY - R + 10} stroke="#f8fafc" strokeWidth="4" strokeLinecap="round" />
          <circle cx={CX} cy={CY} r="8" fill="#f8fafc" />
        </g>
      </svg>

      <div className="gauge-pct">{pct}%</div>
      <div className="gauge-phrase">{formatPlainRisk(clamped)}</div>

      <div className="badge-row">
        <span className="badge">Confidence: {confidence}</span>
        {uncertain && <span className="badge badge-uncertain">UNCERTAIN · Stale feed</span>}
      </div>
    </div>
  );
}
