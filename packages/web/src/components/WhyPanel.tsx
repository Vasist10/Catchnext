import type { EvaluationResponse } from '../types';

interface WhyPanelProps {
  evaluation: EvaluationResponse;
}

export function WhyPanel({ evaluation }: WhyPanelProps) {
  const { inputs, slack } = evaluation;
  const c = slack.sigmaComponents;

  return (
    <section className="card" aria-labelledby="why-title">
      <h2 id="why-title" className="card-title">
        Why this number
      </h2>
      <p className="muted small" style={{ marginTop: 0 }}>
        {evaluation.explanation}
      </p>

      <div className="why-rows">
        <div className="why-row">
          <span>Scheduled slack (after {inputs.transferMin} min transfer)</span>
          <strong>{slack.scheduledMin >= 0 ? `${slack.scheduledMin.toFixed(1)}` : slack.scheduledMin.toFixed(1)} min</strong>
        </div>
        <div className="why-row">
          <span>
            Estimated delay ({inputs.arrivalMethod === 'route_aware' ? `from ${inputs.lastStation}` : 'persistence'})
          </span>
          <strong>−{inputs.delayMin.toFixed(1)} min</strong>
        </div>
        <div className="why-row">
          <span>Staleness allowance (γ × {inputs.dataAgeMin.toFixed(0)} min age)</span>
          <strong>−{slack.stalenessAdjustmentMin.toFixed(1)} min</strong>
        </div>
        <div className="why-row" style={{ border: '1px solid var(--border)' }}>
          <span>Expected slack (μ_S)</span>
          <strong>{slack.expectedMin.toFixed(1)} min</strong>
        </div>
      </div>

      <div className="sigma-grid" aria-label="Uncertainty breakdown">
        <div className="sigma-chip">
          <span>Total σ</span>
          <strong>±{slack.sigmaMin.toFixed(1)} min</strong>
        </div>
        <div className="sigma-chip">
          <span>Horizon (α·m)</span>
          <strong>{c.horizonMin.toFixed(1)} min</strong>
        </div>
        <div className="sigma-chip">
          <span>Data age (β·a)</span>
          <strong>{c.dataAgeMin.toFixed(1)} min</strong>
        </div>
        <div className="sigma-chip">
          <span>Platform (σ_T)</span>
          <strong>{c.transferMin.toFixed(1)} min</strong>
        </div>
        <div className="sigma-chip">
          <span>Base report (σ_0)</span>
          <strong>{c.baseMin.toFixed(1)} min</strong>
        </div>
        <div className="sigma-chip">
          <span>Leg 2 (σ_2)</span>
          <strong>{c.leg2Min.toFixed(1)} min</strong>
        </div>
      </div>

      <p className="muted small" style={{ marginBottom: 0, marginTop: 10 }}>
        {evaluation.modelEstimateNote} Decision: <code>{evaluation.decisionReason}</code>
      </p>
    </section>
  );
}
