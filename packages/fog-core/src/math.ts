/**
 * High-precision standard normal CDF Φ(z) using Abramowitz & Stegun 7.1.26
 * rational approximation for erf(x). Maximum error is < 1.5e-7 (well below 1e-6).
 */
export function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x);

  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;

  const t = 1.0 / (1.0 + p * absX);
  const poly = ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t;
  const y = 1.0 - poly * Math.exp(-absX * absX);

  return sign * y;
}

export function standardNormalCdf(z: number): number {
  if (Number.isNaN(z)) return 0.5;
  if (z <= -10) return 0;
  if (z >= 10) return 1;
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

export function clamp01(value: number): number {
  if (Number.isNaN(value)) return 0.5;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

export function roundTo(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}
