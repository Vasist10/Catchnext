import { describe, expect, it } from 'vitest';
import { clamp01, erf, roundTo, standardNormalCdf } from '../src/math.js';

describe('math', () => {
  it('matches standard normal CDF reference values within 1e-6', () => {
    expect(Math.abs(standardNormalCdf(0) - 0.5)).toBeLessThan(1e-6);
    expect(Math.abs(standardNormalCdf(1.959964) - 0.975)).toBeLessThan(1e-6);
    expect(Math.abs(standardNormalCdf(-1.959964) - 0.025)).toBeLessThan(1e-6);
    expect(Math.abs(standardNormalCdf(1) - 0.8413447)).toBeLessThan(1e-6);
    expect(Math.abs(standardNormalCdf(-1) - 0.1586553)).toBeLessThan(1e-6);
    expect(Math.abs(standardNormalCdf(2.575829) - 0.995)).toBeLessThan(1e-6);
    expect(Math.abs(standardNormalCdf(3) - 0.9986501)).toBeLessThan(1e-6);
  });

  it('handles extreme and NaN values safely', () => {
    expect(standardNormalCdf(-12)).toBe(0);
    expect(standardNormalCdf(12)).toBe(1);
    expect(standardNormalCdf(Number.NaN)).toBe(0.5);
    expect(erf(0)).toBeCloseTo(0, 6);
    expect(clamp01(-0.5)).toBe(0);
    expect(clamp01(1.5)).toBe(1);
    expect(clamp01(Number.NaN)).toBe(0.5);
    expect(roundTo(0.31415, 2)).toBe(0.31);
  });
});
