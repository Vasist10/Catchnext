import { formatTimeShort, type AlertState, type BackupOption } from '../types';

interface RouteCorridorMapProps {
  leg1TrainNo: string;
  leg2TrainNo: string;
  lastStation: string | null;
  transferStation: string;
  destination: string;
  schedArrIso: string;
  schedDepIso: string;
  delayMin: number;
  stalenessMin: number;
  transferMin: number;
  preset: string;
  expectedSlackMin: number;
  pMiss: number;
  state: AlertState;
  uncertain: boolean;
  nextService: BackupOption | null;
}

const INBOUND_STATIONS = [
  { code: 'NDLS', label: 'New Delhi', minToCnb: 315 },
  { code: 'GZB', label: 'Ghaziabad', minToCnb: 287 },
  { code: 'ALJN', label: 'Aligarh', minToCnb: 210 },
  { code: 'TDL', label: 'Tundla', minToCnb: 145 },
  { code: 'ETW', label: 'Etawah', minToCnb: 90 },
  { code: 'CNB', label: 'Kanpur Ctrl', minToCnb: 0 },
];

const STATE_COLOR: Record<AlertState, string> = {
  OK: '#34d399',
  WATCH: '#fbbf24',
  AT_RISK: '#f97316',
  LIKELY_MISSED: '#f87171',
};

function addMinutesToHHMM(iso: string, addMin: number): string {
  const m = iso.match(/T(\d{2}):(\d{2})/);
  if (!m) return iso;
  const total = ((Number(m[1]) * 60 + Number(m[2]) + Math.round(addMin)) % 1440 + 1440) % 1440;
  const hh = String(Math.floor(total / 60)).padStart(2, '0');
  const mm = String(total % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function RouteCorridorMap({
  leg1TrainNo,
  leg2TrainNo,
  lastStation,
  transferStation,
  destination,
  schedArrIso,
  schedDepIso,
  delayMin,
  stalenessMin,
  transferMin,
  preset,
  expectedSlackMin,
  pMiss,
  state,
  uncertain,
  nextService,
}: RouteCorridorMapProps) {
  const accent = uncertain ? '#a78bfa' : STATE_COLOR[state];
  const currentIdx = lastStation
    ? Math.max(
        0,
        INBOUND_STATIONS.findIndex((s) => s.code === lastStation)
      )
    : INBOUND_STATIONS.length - 2;
  const currentStation = INBOUND_STATIONS[currentIdx] ?? INBOUND_STATIONS[4]!;
  const effectiveDelay = delayMin + stalenessMin;
  const etaStr = addMinutesToHHMM(schedArrIso, delayMin);
  const schedArrStr = formatTimeShort(schedArrIso);
  const schedDepStr = formatTimeShort(schedDepIso);
  const leg2CatchPct = Math.round((1 - pMiss) * 100);
  const bookedRiskColor = pMiss >= 0.5 ? '#f87171' : pMiss >= 0.25 ? '#fbbf24' : '#34d399';
  const isAtRiskOrMissed = state === 'AT_RISK' || state === 'LIKELY_MISSED';

  // Widescreen SVG geometry: Inbound Leg 1 -> Transfer Hub (CNB) -> Forking Leg 2 & Backup -> Destination (PRYJ)
  const width = 1080;
  const height = 228;
  const trackY = 114;
  const startX = 48;
  const hubX = 568;
  const forkX = 678;
  const destX = 1024;
  const leg2Y = 64;
  const backupY = 166;
  const stepX = (hubX - startX) / (INBOUND_STATIONS.length - 1);
  const xAt = (i: number) => startX + i * stepX;

  // Generate subtle railway sleeper tick marks
  const sleepers: number[] = [];
  for (let x = startX; x < hubX; x += 18) sleepers.push(x);

  return (
    <section className="card corridor-card" aria-label="Full track connection diagram">
      <div className="corridor-header">
        <div>
          <h2 className="card-title" style={{ margin: 0 }}>
            Live junction & connection map
          </h2>
          <p className="muted small" style={{ margin: '2px 0 0' }}>
            Follow incoming <strong className="mono">Train {leg1TrainNo}</strong> into{' '}
            <strong>{transferStation}</strong>, through your platform walk, onto your booked train or best backup.
          </p>
        </div>

        <div className="badge-row">
          <span className="delay-pill" style={{ borderColor: accent, color: accent }}>
            {delayMin > 0 ? `+${Math.round(delayMin)} min late` : 'On time'}
            {lastStation ? ` · at ${lastStation}` : ''}
          </span>
          <span className="badge mono">
            {currentStation.minToCnb > 0 ? `${currentStation.minToCnb}m run to ${transferStation}` : `At ${transferStation}`}
          </span>
        </div>
      </div>

      {/* Clear 4-step strip summarizing the exact connection handoff */}
      <div className="handoff-strip">
        <div className="handoff-step">
          <span className="handoff-kicker">1. LEG 1 INBOUND</span>
          <strong className="mono">Train {leg1TrainNo}</strong>
          <span className="muted small">
            Sched {schedArrStr} → <b style={{ color: accent }}>ETA {etaStr}</b>
          </span>
        </div>
        <div className="handoff-arrow" aria-hidden="true">→</div>
        <div className="handoff-step" style={{ borderColor: accent }}>
          <span className="handoff-kicker">2. TRANSFER @ {transferStation}</span>
          <strong className="mono">{transferMin} min ({preset})</strong>
          <span className="small" style={{ color: expectedSlackMin >= 0 ? '#7be8bc' : '#ff9eaa' }}>
            {expectedSlackMin >= 0
              ? `~${expectedSlackMin.toFixed(1)}m cushion left`
              : `~${Math.abs(expectedSlackMin).toFixed(1)}m short`}
          </span>
        </div>
        <div className="handoff-arrow" aria-hidden="true">→</div>
        <div className="handoff-step" style={{ borderColor: bookedRiskColor }}>
          <span className="handoff-kicker">3. BOOKED LEG 2</span>
          <strong className="mono">
            {leg2TrainNo} · {schedDepStr}
          </strong>
          <span className="small" style={{ color: bookedRiskColor }}>
            {leg2CatchPct}% catchable ({state.replace('_', ' ')})
          </span>
        </div>
        <div className="handoff-arrow" aria-hidden="true">⇢</div>
        <div className={`handoff-step ${nextService ? 'handoff-backup' : ''}`}>
          <span className="handoff-kicker">4. {nextService ? 'BEST BACKUP' : 'NO BACKUP'}</span>
          <strong className="mono">
            {nextService ? `${nextService.trainNo} · ${nextService.dep}` : 'None in 3 hrs'}
          </strong>
          <span className="small" style={{ color: nextService ? '#7be8bc' : 'var(--text-muted)' }}>
            {nextService
              ? `PF ${nextService.platform} · ${Math.round(nextService.pCatch * 100)}% (+${nextService.waitMin}m)`
              : 'Escalates earlier'}
          </span>
        </div>
      </div>

      <div className="corridor-svg-wrap">
        <svg viewBox={`0 0 ${width} ${height}`} width="100%" height="auto" role="img" style={{ minWidth: 680 }}>
          <defs>
            <linearGradient id="leg1DoneGrad" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#e8a838" />
              <stop offset="100%" stopColor={accent} />
            </linearGradient>
            <filter id="trainGlow" x="-60%" y="-60%" width="220%" height="220%">
              <feGaussianBlur stdDeviation="4" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Subtle section zone labels */}
          <text x={(startX + hubX) / 2} y="24" textAnchor="middle" fill="#8a8177" fontSize="11" fontWeight="700" letterSpacing="1.2">
            LEG 1 · INCOMING TRACK (NDLS → {transferStation})
          </text>
          <text x={(hubX + destX) / 2} y="24" textAnchor="middle" fill="#8a8177" fontSize="11" fontWeight="700" letterSpacing="1.2">
            INTERCHANGE & ONWARD BRANCHES ({transferStation} → {destination})
          </text>

          {/* Railway sleeper ticks on Leg 1 */}
          {sleepers.map((x) => (
            <line key={x} x1={x} y1={trackY - 7} x2={x} y2={trackY + 7} stroke="#2a2420" strokeWidth="2.5" />
          ))}

          {/* Base Leg 1 rail */}
          <line x1={startX} y1={trackY} x2={hubX} y2={trackY} stroke="#3c342e" strokeWidth="7" strokeLinecap="round" />

          {/* Active Leg 1 progress rail */}
          <line
            x1={startX}
            y1={trackY}
            x2={xAt(currentIdx)}
            y2={trackY}
            stroke="url(#leg1DoneGrad)"
            strokeWidth="7"
            strokeLinecap="round"
          />

          {/* Projected delayed segment from current station into CNB */}
          {currentIdx < INBOUND_STATIONS.length - 1 && (
            <line
              x1={xAt(currentIdx)}
              y1={trackY}
              x2={hubX}
              y2={trackY}
              stroke={accent}
              strokeWidth="4"
              strokeDasharray="8 7"
              strokeOpacity="0.65"
            />
          )}

          {/* Branch 1: Booked Leg 2 curve */}
          <path
            d={`M ${hubX} ${trackY} C ${hubX + 44} ${trackY}, ${forkX - 44} ${leg2Y}, ${forkX} ${leg2Y} L ${destX} ${leg2Y}`}
            fill="none"
            stroke={bookedRiskColor}
            strokeWidth={isAtRiskOrMissed ? 4 : 6}
            strokeDasharray={isAtRiskOrMissed ? '7 6' : undefined}
            strokeOpacity={isAtRiskOrMissed ? 0.72 : 0.95}
          />

          {/* Branch 2: Recommended Backup curve */}
          {nextService && (
            <path
              d={`M ${hubX} ${trackY} C ${hubX + 44} ${trackY}, ${forkX - 44} ${backupY}, ${forkX} ${backupY} L ${destX} ${backupY}`}
              fill="none"
              stroke="#34d399"
              strokeWidth={isAtRiskOrMissed ? 6.5 : 4}
              strokeOpacity={isAtRiskOrMissed ? 0.98 : 0.6}
            />
          )}

          {/* Station nodes along Leg 1 */}
          {INBOUND_STATIONS.map((st, idx) => {
            const x = xAt(idx);
            const isHub = idx === INBOUND_STATIONS.length - 1;
            const isCurrent = idx === currentIdx;
            const passed = idx < currentIdx;

            if (isHub) return null;

            return (
              <g key={st.code}>
                {isCurrent && (
                  <circle
                    className="pulse-ring"
                    cx={x}
                    cy={trackY}
                    r="16"
                    fill={accent}
                    fillOpacity="0.22"
                    stroke={accent}
                    strokeWidth="2.5"
                  />
                )}
                <circle
                  cx={x}
                  cy={trackY}
                  r={isCurrent ? 9.5 : 5.5}
                  fill={isCurrent ? accent : passed ? '#e8a838' : '#241e1a'}
                  stroke={isCurrent ? '#fff8ed' : passed ? '#ffd88a' : '#6e645b'}
                  strokeWidth={isCurrent ? 2.5 : 1.8}
                  filter={isCurrent ? 'url(#trainGlow)' : undefined}
                />

                {isCurrent && (
                  <g transform={`translate(${x}, ${trackY - 38})`}>
                    <rect x="-54" y="-15" width="108" height="24" rx="12" fill={accent} />
                    <text x="0" y="1" textAnchor="middle" fill="#0d0907" fontSize="11" fontWeight="800">
                      {delayMin > 0 ? `T-${leg1TrainNo} · +${Math.round(delayMin)}m` : `T-${leg1TrainNo} · LIVE`}
                    </text>
                  </g>
                )}

                <text
                  x={x}
                  y={trackY + 29}
                  textAnchor="middle"
                  fill={isCurrent ? '#fff8ed' : '#b5aba0'}
                  fontSize="12"
                  fontWeight={isCurrent ? '800' : '600'}
                >
                  {st.code}
                </text>
                <text x={x} y={trackY + 45} textAnchor="middle" fill="#8a8177" fontSize="10.5">
                  {st.label}
                </text>
              </g>
            );
          })}

          {/* Transfer Interchange Hub (CNB) */}
          <g transform={`translate(${hubX}, ${trackY})`}>
            <rect
              x="-52"
              y="-46"
              width="104"
              height="92"
              rx="16"
              fill="#191411"
              stroke={accent}
              strokeWidth="2.5"
            />
            <text x="0" y="-22" textAnchor="middle" fill="#e8a838" fontSize="11" fontWeight="700">
              TRANSFER
            </text>
            <text x="0" y="-2" textAnchor="middle" fill="#fff8ed" fontSize="18" fontWeight="800">
              {transferStation}
            </text>
            <text x="0" y="16" textAnchor="middle" fill="#b5aba0" fontSize="11">
              Walk {transferMin}m
            </text>
            <text x="0" y="33" textAnchor="middle" fill={accent} fontSize="10.5" fontWeight="700">
              {effectiveDelay > 0 ? `ETA ${etaStr}` : `Arr ${schedArrStr}`}
            </text>
          </g>

          {/* Booked Leg 2 Card along top branch */}
          <g transform={`translate(${forkX + 26}, ${leg2Y})`}>
            <rect
              x="0"
              y="-26"
              width="250"
              height="52"
              rx="12"
              fill="#1c1512"
              stroke={bookedRiskColor}
              strokeWidth={isAtRiskOrMissed ? 1.8 : 2.5}
            />
            <text x="14" y="-4" fill="#fff8ed" fontSize="13" fontWeight="800">
              Booked {leg2TrainNo} · {schedDepStr}
            </text>
            <text x="14" y="14" fill={bookedRiskColor} fontSize="11.5" fontWeight="700">
              {leg2CatchPct}% catchable · {state.replace('_', ' ')}
            </text>
          </g>

          {/* Backup Train Card along bottom branch */}
          <g transform={`translate(${forkX + 26}, ${backupY})`}>
            <rect
              x="0"
              y="-26"
              width="250"
              height="52"
              rx="12"
              fill={nextService ? '#112920' : '#1b1715'}
              stroke={nextService ? '#34d399' : '#574e47'}
              strokeWidth={isAtRiskOrMissed && nextService ? 2.5 : 1.6}
            />
            {nextService ? (
              <>
                <text x="14" y="-4" fill="#eafff5" fontSize="13" fontWeight="800">
                  Backup {nextService.trainNo} · {nextService.dep} (PF {nextService.platform})
                </text>
                <text x="14" y="14" fill="#7be8bc" fontSize="11.5" fontWeight="700">
                  {Math.round(nextService.pCatch * 100)}% catchable · +{nextService.waitMin}m later
                  {isAtRiskOrMissed ? ' · TAKE THIS' : ''}
                </text>
              </>
            ) : (
              <>
                <text x="14" y="-4" fill="#b5aba0" fontSize="13" fontWeight="700">
                  No backup train in 3 hrs
                </text>
                <text x="14" y="14" fill="#8a8177" fontSize="11">
                  Early warning threshold active (35%)
                </text>
              </>
            )}
          </g>

          {/* Destination nodes */}
          {[leg2Y, backupY].map((y, i) => (
            <g key={i} transform={`translate(${destX}, ${y})`}>
              <circle
                cx="0"
                cy="0"
                r="8"
                fill={i === 1 && nextService ? '#34d399' : bookedRiskColor}
                stroke="#fff8ed"
                strokeWidth="2.2"
              />
              <text x="0" y="24" textAnchor="middle" fill="#fff8ed" fontSize="11.5" fontWeight="800">
                {destination}
              </text>
            </g>
          ))}
        </svg>
      </div>
    </section>
  );
}
