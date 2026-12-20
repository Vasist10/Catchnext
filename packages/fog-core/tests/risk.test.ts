import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { calculateRisk, getConfidence } from '../src/risk.js';

describe('risk model — worked examples from architecture doc', () => {
  // Scheduled arrival 18:40, leg 2 departs 19:10 (window = 30 min), now = 17:50 (m = 50)
  const baseWindow = 30;
  const baseHorizon = 50;

  it('row 1: nearly on time (d=5, a=2, standard) -> P(miss) ≈ 0.02', () => {
    const r = calculateRisk({
      scheduledWindowMin: baseWindow,
      estimatedDelayMin: 5,
      dataAgeMin: 2,
      minutesToArrival: baseHorizon,
      preset: 'standard',
    });
    expect(r.muSlackMin).toBeCloseTo(12.6, 1);
    expect(r.sigmaMin).toBeCloseTo(6.3, 1);
    expect(Math.abs(r.pMiss - 0.02)).toBeLessThan(0.005);
    expect(r.uncertain).toBe(false);
    expect(r.confidence).toBe('MEDIUM');
  });

  it('row 2: slipping (d=14, a=4, standard) -> P(miss) ≈ 0.31', () => {
    const r = calculateRisk({
      scheduledWindowMin: baseWindow,
      estimatedDelayMin: 14,
      dataAgeMin: 4,
      minutesToArrival: baseHorizon,
      preset: 'standard',
    });
    expect(r.muSlackMin).toBeCloseTo(3.2, 1);
    expect(r.sigmaMin).toBeCloseTo(6.5, 1);
    expect(Math.abs(r.pMiss - 0.31)).toBeLessThan(0.005);
    expect(r.uncertain).toBe(false);
  });

  it('row 3: late (d=20, a=4, standard) -> P(miss) ≈ 0.67', () => {
    const r = calculateRisk({
      scheduledWindowMin: baseWindow,
      estimatedDelayMin: 20,
      dataAgeMin: 4,
      minutesToArrival: baseHorizon,
      preset: 'standard',
    });
    expect(r.muSlackMin).toBeCloseTo(-2.8, 1);
    expect(r.sigmaMin).toBeCloseTo(6.5, 1);
    expect(Math.abs(r.pMiss - 0.67)).toBeLessThan(0.005);
  });

  it('row 4: feed goes silent (d=14, a=25, standard) -> P(miss) ≈ 0.53, UNCERTAIN', () => {
    const r = calculateRisk({
      scheduledWindowMin: baseWindow,
      estimatedDelayMin: 14,
      dataAgeMin: 25,
      minutesToArrival: baseHorizon,
      preset: 'standard',
    });
    expect(r.muSlackMin).toBeCloseTo(-1.0, 1);
    expect(r.sigmaMin).toBeCloseTo(13.9, 1);
    expect(Math.abs(r.pMiss - 0.53)).toBeLessThan(0.005);
    expect(r.uncertain).toBe(true);
    expect(r.confidence).toBe('LOW');
  });

  it('row 5: same delay, family preset (d=14, a=4, family) -> P(miss) ≈ 0.74', () => {
    const r = calculateRisk({
      scheduledWindowMin: baseWindow,
      estimatedDelayMin: 14,
      dataAgeMin: 4,
      minutesToArrival: baseHorizon,
      preset: 'family',
    });
    expect(r.muSlackMin).toBeCloseTo(-4.8, 1);
    expect(r.sigmaMin).toBeCloseTo(7.4, 1);
    expect(Math.abs(r.pMiss - 0.74)).toBeLessThan(0.005);
  });

  it('computes confidence thresholds cleanly', () => {
    expect(getConfidence(3.5)).toBe('HIGH');
    expect(getConfidence(5.0)).toBe('MEDIUM');
    expect(getConfidence(9.9)).toBe('MEDIUM');
    expect(getConfidence(10.0)).toBe('LOW');
  });

  it('clamps station walk add-on to [0, 6]', () => {
    const low = calculateRisk({
      scheduledWindowMin: 30,
      estimatedDelayMin: 10,
      dataAgeMin: 0,
      minutesToArrival: 0,
      preset: 'solo',
      stationWalkAddOnMin: -5,
    });
    const high = calculateRisk({
      scheduledWindowMin: 30,
      estimatedDelayMin: 10,
      dataAgeMin: 0,
      minutesToArrival: 0,
      preset: 'solo',
      stationWalkAddOnMin: 20,
    });
    expect(low.transferMin).toBe(8);
    expect(high.transferMin).toBe(14);
  });
});

describe('risk model — property tests', () => {
  const presetArb = fc.constantFrom('solo' as const, 'standard' as const, 'family' as const);

  it('P(miss) is always in [0, 1] and never NaN, including m=0 and a=0', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -60, max: 360, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 240, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 120, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 360, noNaN: true, noDefaultInfinity: true }),
        presetArb,
        (windowMin, delayMin, ageMin, horizonMin, preset) => {
          const r = calculateRisk({
            scheduledWindowMin: windowMin,
            estimatedDelayMin: delayMin,
            dataAgeMin: ageMin,
            minutesToArrival: horizonMin,
            preset,
          });
          expect(Number.isNaN(r.pMiss)).toBe(false);
          expect(r.pMiss).toBeGreaterThanOrEqual(0);
          expect(r.pMiss).toBeLessThanOrEqual(1);
          expect(r.pCatch).toBeCloseTo(1 - r.pMiss, 12);
        }
      )
    );
  });

  it('P(miss) does not decrease as reported delay grows', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 5, max: 180, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 100, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 60, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 60, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 120, noNaN: true, noDefaultInfinity: true }),
        presetArb,
        (windowMin, d1, delta, ageMin, horizonMin, preset) => {
          const r1 = calculateRisk({
            scheduledWindowMin: windowMin,
            estimatedDelayMin: d1,
            dataAgeMin: ageMin,
            minutesToArrival: horizonMin,
            preset,
          });
          const r2 = calculateRisk({
            scheduledWindowMin: windowMin,
            estimatedDelayMin: d1 + delta,
            dataAgeMin: ageMin,
            minutesToArrival: horizonMin,
            preset,
          });
          expect(r2.pMiss).toBeGreaterThanOrEqual(r1.pMiss - 1e-12);
        }
      )
    );
  });

  it('P(miss) does not increase as scheduled slack grows', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 5, max: 180, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 60, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 120, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 60, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 120, noNaN: true, noDefaultInfinity: true }),
        presetArb,
        (w1, delta, delayMin, ageMin, horizonMin, preset) => {
          const r1 = calculateRisk({
            scheduledWindowMin: w1,
            estimatedDelayMin: delayMin,
            dataAgeMin: ageMin,
            minutesToArrival: horizonMin,
            preset,
          });
          const r2 = calculateRisk({
            scheduledWindowMin: w1 + delta,
            estimatedDelayMin: delayMin,
            dataAgeMin: ageMin,
            minutesToArrival: horizonMin,
            preset,
          });
          expect(r2.pMiss).toBeLessThanOrEqual(r1.pMiss + 1e-12);
        }
      )
    );
  });

  it('P(miss) does not decrease as platform-change time grows', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 5, max: 180, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 120, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 60, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 120, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 3, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 3, noNaN: true, noDefaultInfinity: true }),
        (windowMin, delayMin, ageMin, horizonMin, add1, addDelta) => {
          const r1 = calculateRisk({
            scheduledWindowMin: windowMin,
            estimatedDelayMin: delayMin,
            dataAgeMin: ageMin,
            minutesToArrival: horizonMin,
            preset: 'standard',
            stationWalkAddOnMin: add1,
          });
          const r2 = calculateRisk({
            scheduledWindowMin: windowMin,
            estimatedDelayMin: delayMin,
            dataAgeMin: ageMin,
            minutesToArrival: horizonMin,
            preset: 'standard',
            stationWalkAddOnMin: add1 + addDelta,
          });
          expect(r2.pMiss).toBeGreaterThanOrEqual(r1.pMiss - 1e-12);
        }
      )
    );
  });

  it('when μ_S > 0, P(miss) does not decrease as data age grows', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 30, max: 120, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 15, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 10, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 10, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 60, noNaN: true, noDefaultInfinity: true }),
        presetArb,
        (windowMin, delayMin, a1, aDelta, horizonMin, preset) => {
          const r1 = calculateRisk({
            scheduledWindowMin: windowMin,
            estimatedDelayMin: delayMin,
            dataAgeMin: a1,
            minutesToArrival: horizonMin,
            preset,
          });
          const r2 = calculateRisk({
            scheduledWindowMin: windowMin,
            estimatedDelayMin: delayMin,
            dataAgeMin: a1 + aDelta,
            minutesToArrival: horizonMin,
            preset,
          });
          if (r1.muSlackMin > 0 && r2.muSlackMin > 0) {
            expect(r2.pMiss).toBeGreaterThanOrEqual(r1.pMiss - 1e-12);
          }
        }
      )
    );
  });
});
