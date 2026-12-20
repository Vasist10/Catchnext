import { formatTimeShort, type EvaluationResponse } from '../types';

interface ConnectionSlackBarProps {
  schedArrIso: string;
  schedDepIso: string;
  evaluation: EvaluationResponse;
}

export function ConnectionSlackBar({
  schedArrIso,
  schedDepIso,
  evaluation,
}: ConnectionSlackBarProps) {
  const { inputs, slack } = evaluation;
  const totalWindowMin = Math.max(10, slack.scheduledMin + inputs.transferMin);
  const scaleMax = Math.max(
    totalWindowMin,
    inputs.delayMin + slack.stalenessAdjustmentMin + inputs.transferMin
  );
  const pct = (val: number) => `${Math.max(0, Math.min(100, (val / scaleMax) * 100)).toFixed(1)}%`;

  const delayPct = pct(inputs.delayMin);
  const stalePct = pct(slack.stalenessAdjustmentMin);
  const walkPct = pct(inputs.transferMin);
  const remainingMin = slack.expectedMin;
  const cushionPct = remainingMin > 0 ? pct(remainingMin) : '0%';
  const missShortfall = remainingMin < 0 ? Math.abs(remainingMin) : 0;

  return (
    <section className="card" aria-label="Visual transfer slack breakdown">
      <div className="corridor-header">
        <h2 className="card-title" style={{ margin: 0 }}>
          Transfer race at a glance
        </h2>
        <span
          className="badge"
          style={{
            borderColor: remainingMin >= 0 ? '#1e6b4f' : '#c25525',
            color: remainingMin >= 0 ? '#7ef2be' : '#ff9c73',
          }}
        >
          {remainingMin >= 0
            ? `~${remainingMin.toFixed(1)} min cushion`
            : `~${missShortfall.toFixed(1)} min short`}
        </span>
      </div>

      <div className="slack-track-labels">
        <span>Sched. arrival {formatTimeShort(schedArrIso)}</span>
        <span>Leg 2 departs {formatTimeShort(schedDepIso)}</span>
      </div>

      <div className="slack-track" role="img" aria-label="Breakdown of delay, staleness, walk time, and slack">
        {inputs.delayMin > 0 && (
          <div
            className="slack-seg slack-delay"
            style={{ width: delayPct }}
            title={`Estimated delay: ${inputs.delayMin.toFixed(1)} min`}
          />
        )}
        {slack.stalenessAdjustmentMin > 0.1 && (
          <div
            className="slack-seg slack-stale"
            style={{ width: stalePct }}
            title={`Staleness allowance: ${slack.stalenessAdjustmentMin.toFixed(1)} min`}
          />
        )}
        <div
          className="slack-seg slack-walk"
          style={{ width: walkPct }}
          title={`Platform change (${inputs.preset}): ${inputs.transferMin} min`}
        />
        {remainingMin > 0 && (
          <div
            className="slack-seg slack-cushion"
            style={{ width: cushionPct }}
            title={`Expected cushion: ${remainingMin.toFixed(1)} min`}
          />
        )}
        {/* Vertical marker for original Leg 2 departure */}
        <div className="slack-deadline" style={{ left: pct(totalWindowMin) }} />
      </div>

      <div className="slack-legend">
        <span>
          <i className="dot-delay" /> Delay ({inputs.delayMin.toFixed(1)}m)
        </span>
        <span>
          <i className="dot-stale" /> Stale ({slack.stalenessAdjustmentMin.toFixed(1)}m)
        </span>
        <span>
          <i className="dot-walk" /> Walk ({inputs.transferMin}m)
        </span>
        <span>
          <i className="dot-cushion" /> {remainingMin >= 0 ? `Cushion (${remainingMin.toFixed(1)}m)` : 'No cushion'}
        </span>
      </div>
    </section>
  );
}
