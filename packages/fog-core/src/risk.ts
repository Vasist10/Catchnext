import { RISK_CONFIG, TRANSFER_PRESETS, type PresetId } from './config.js';
import { clamp01, standardNormalCdf } from './math.js';
import type { ConfidenceLevel, RiskResult } from './types.js';

export interface RiskInput {
  /** Scheduled slack between leg 1 arrival and leg 2 departure (D - A), in minutes. */
  scheduledWindowMin: number;
  /** Estimated delay of leg 1 at transfer station (d̂), in minutes. */
  estimatedDelayMin: number;
  /** Estimated delay of leg 2 (e), usually 0. */
  leg2DelayMin?: number;
  /** Minutes since the last observation (a). Never negative. */
  dataAgeMin: number;
  /** Minutes from now until scheduled arrival (m). Never negative. */
  minutesToArrival: number;
  /** Traveller transfer preset. */
  preset: PresetId;
  /** Optional station walking add-on (0 to 6 minutes). */
  stationWalkAddOnMin?: number;
  /** Override leg 2 delay uncertainty (σ_2), e.g. 3 min for unknown backups. */
  sigma2Override?: number;
}

export interface RiskParams {
  sigma0: number;
  alpha: number;
  beta: number;
  gamma: number;
  sigma2: number;
  confidenceHighMax: number;
  confidenceMediumMax: number;
  staleThresholdMin: number;
}

export function getConfidence(sigmaDataMin: number, params: RiskParams = RISK_CONFIG): ConfidenceLevel {
  if (sigmaDataMin < params.confidenceHighMax) return 'HIGH';
  if (sigmaDataMin < params.confidenceMediumMax) return 'MEDIUM';
  return 'LOW';
}

/**
 * Closed-form statistical connection risk model.
 *
 *   μ_S = (D + e) - (A + d̂ + γ·a) - T
 *   σ²  = σ₀² + (α·m)² + (β·a)² + σ_T² + σ₂²
 *   P(miss) = Φ(-μ_S / σ)
 *
 * Returns model-estimated probabilities (not historically calibrated).
 */
export function calculateRisk(input: RiskInput, params: RiskParams = RISK_CONFIG): RiskResult {
  const presetCfg = TRANSFER_PRESETS[input.preset];
  const walkAddOn = Math.min(
    RISK_CONFIG.maxStationAddOnMin,
    Math.max(0, input.stationWalkAddOnMin ?? 0)
  );
  const transferMin = presetCfg.transferMin + walkAddOn;
  const leg2DelayMin = input.leg2DelayMin ?? 0;

  const dataAgeMin = Math.max(0, Number.isFinite(input.dataAgeMin) ? input.dataAgeMin : 0);
  const minutesToArrival = Math.max(0, Number.isFinite(input.minutesToArrival) ? input.minutesToArrival : 0);
  const estimatedDelayMin = Number.isFinite(input.estimatedDelayMin) ? input.estimatedDelayMin : 0;

  const scheduledSlackMin = input.scheduledWindowMin - transferMin;
  const stalenessAdjustmentMin = params.gamma * dataAgeMin;
  const muSlackMin =
    input.scheduledWindowMin + leg2DelayMin - (estimatedDelayMin + stalenessAdjustmentMin) - transferMin;

  const sigma0Min = params.sigma0;
  const horizonMin = params.alpha * minutesToArrival;
  const dataAgeSpreadMin = params.beta * dataAgeMin;
  const transferSpreadMin = presetCfg.sigmaT;
  const leg2SpreadMin = input.sigma2Override ?? params.sigma2;

  const sigmaDataSq = sigma0Min ** 2 + horizonMin ** 2 + dataAgeSpreadMin ** 2;
  const sigmaDataMin = Math.sqrt(sigmaDataSq);
  const sigmaSq = sigmaDataSq + transferSpreadMin ** 2 + leg2SpreadMin ** 2;
  const sigmaMin = Math.sqrt(sigmaSq);

  const pMiss = sigmaMin === 0 ? (muSlackMin < 0 ? 1 : 0) : clamp01(standardNormalCdf(-muSlackMin / sigmaMin));
  const pCatch = clamp01(1 - pMiss);

  return {
    pMiss,
    pCatch,
    muSlackMin,
    scheduledSlackMin,
    stalenessAdjustmentMin,
    sigmaMin,
    sigmaDataMin,
    components: {
      sigma0Min,
      horizonMin,
      dataAgeMin: dataAgeSpreadMin,
      transferMin: transferSpreadMin,
      leg2Min: leg2SpreadMin,
    },
    confidence: getConfidence(sigmaDataMin, params),
    uncertain: dataAgeMin > params.staleThresholdMin,
    dataAgeMin,
    minutesToArrival,
    transferMin,
    leg2DelayMin,
  };
}
