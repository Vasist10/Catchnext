import type { EvaluationResponse } from '@fog-mode/core';

export interface DecisionLogPayload {
  event: 'evaluation';
  tripId: string;
  mode: string;
  scenarioId?: string;
  evaluatedAt: string;
  inputs: EvaluationResponse['inputs'];
  muSlackMin: number;
  sigmaMin: number;
  pMiss: number;
  state: EvaluationResponse['state'];
  uncertain: boolean;
  reason: string;
  alertId: string | null;
  alertType: string | null;
  latencyMs: number;
}

export function emitDecisionLog(ev: EvaluationResponse, latencyMs: number): void {
  const payload: DecisionLogPayload = {
    event: 'evaluation',
    tripId: ev.tripId,
    mode: ev.mode,
    scenarioId: ev.scenarioId,
    evaluatedAt: ev.evaluatedAt,
    inputs: ev.inputs,
    muSlackMin: ev.slack.expectedMin,
    sigmaMin: ev.slack.sigmaMin,
    pMiss: ev.pMiss,
    state: ev.state,
    uncertain: ev.uncertain,
    reason: ev.decisionReason,
    alertId: ev.alert?.alertId ?? null,
    alertType: ev.alert?.type ?? null,
    latencyMs,
  };
  console.log(JSON.stringify(payload));
}

export function emitEmfMetric(
  namespace: string,
  metrics: Array<{ name: string; unit: 'Count' | 'Milliseconds'; value: number }>,
  dimensions: Record<string, string> = {}
): void {
  const dimKeys = Object.keys(dimensions);
  const emf: Record<string, unknown> = {
    _aws: {
      Timestamp: Date.now(),
      CloudWatchMetrics: [
        {
          Namespace: namespace,
          Dimensions: dimKeys.length > 0 ? [dimKeys] : [[]],
          Metrics: metrics.map((m) => ({ Name: m.name, Unit: m.unit })),
        },
      ],
    },
    ...dimensions,
  };
  for (const m of metrics) {
    emf[m.name] = m.value;
  }
  console.log(JSON.stringify(emf));
}
