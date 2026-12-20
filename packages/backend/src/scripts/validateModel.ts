import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { RISK_CONFIG, TRANSFER_PRESETS, calculateRisk, type PresetId } from '@fog-mode/core';

interface BenchmarkRow {
  windowMin: number;
  delayMin: number;
  dataAgeMin: number;
  minutesToArrival: number;
  preset: PresetId;
  actualMissed: 0 | 1;
  actualDelayAtTransferMin: number;
}

interface ReliabilityBin {
  label: string;
  count: number;
  meanPredicted: number;
  observedMissRate: number;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalSample(rand: () => number): number {
  const u1 = Math.max(1e-12, rand());
  const u2 = rand();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function generateSyntheticBenchmark(count = 2000): BenchmarkRow[] {
  const rand = mulberry32(20261221);
  const presets: PresetId[] = ['solo', 'standard', 'family'];
  const rows: BenchmarkRow[] = [];

  for (let i = 0; i < count; i++) {
    const windowMin = 15 + Math.floor(rand() * 46); // 15–60 min
    const delayMin = Math.max(0, Math.round(Math.exp(2.3 + 0.55 * normalSample(rand))));
    const dataAgeMin = rand() < 0.2 ? 11 + Math.floor(rand() * 18) : Math.floor(rand() * 8);
    const minutesToArrival = 10 + Math.floor(rand() * 80);
    const preset = presets[i % presets.length]!;
    const presetCfg = TRANSFER_PRESETS[preset];

    // Right-skewed outcome noise (fog delays tend to worsen more than recover)
    const horizonNoise = RISK_CONFIG.alpha * minutesToArrival * normalSample(rand);
    const staleNoise =
      RISK_CONFIG.gamma * dataAgeMin + RISK_CONFIG.beta * dataAgeMin * normalSample(rand);
    const baseNoise = RISK_CONFIG.sigma0 * normalSample(rand);
    const rightTailSpike = rand() < 0.12 ? Math.abs(normalSample(rand)) * 8 : 0;

    const actualDelayAtTransferMin = Math.max(
      0,
      delayMin + baseNoise + horizonNoise + staleNoise + rightTailSpike
    );
    const actualTransferMin = Math.max(3, presetCfg.transferMin + presetCfg.sigmaT * normalSample(rand));
    const actualLeg2DelayMin = Math.max(0, RISK_CONFIG.sigma2 * normalSample(rand));
    const actualSlack = windowMin + actualLeg2DelayMin - actualDelayAtTransferMin - actualTransferMin;
    const actualMissed: 0 | 1 = actualSlack < 0 ? 1 : 0;

    rows.push({
      windowMin,
      delayMin,
      dataAgeMin,
      minutesToArrival,
      preset,
      actualMissed,
      actualDelayAtTransferMin,
    });
  }

  return rows;
}

function loadCsv(csvPath: string): BenchmarkRow[] {
  const raw = readFileSync(csvPath, 'utf8').trim().split(/\r?\n/);
  const rows: BenchmarkRow[] = [];
  for (let i = 1; i < raw.length; i++) {
    const line = raw[i]?.trim();
    if (!line) continue;
    const [windowMin, delayMin, dataAgeMin, minutesToArrival, preset, actualMissed, actualDelay] =
      line.split(',').map((s) => s.trim());
    const p: PresetId =
      preset === 'solo' || preset === 'family' ? preset : 'standard';
    rows.push({
      windowMin: Number(windowMin),
      delayMin: Number(delayMin),
      dataAgeMin: Number(dataAgeMin),
      minutesToArrival: Number(minutesToArrival),
      preset: p,
      actualMissed: Number(actualMissed) >= 1 ? 1 : 0,
      actualDelayAtTransferMin: actualDelay !== undefined ? Number(actualDelay) : Number(delayMin),
    });
  }
  return rows;
}

function main() {
  const csvIdx = process.argv.indexOf('--csv');
  const csvPath = csvIdx >= 0 ? process.argv[csvIdx + 1] : undefined;
  const isSynthetic = !csvPath;
  const rows = csvPath ? loadCsv(csvPath) : generateSyntheticBenchmark(2000);

  if (rows.length === 0) {
    throw new Error('Validation dataset is empty.');
  }

  let brierSum = 0;
  let logLossSum = 0;
  let absDelayErrSum = 0;
  let alertedCount = 0;
  let falseAlerts = 0;
  let actualMisses = 0;
  let missedRisks = 0;

  const binRanges = [
    { label: '0–20%', min: 0, max: 0.2, pred: 0, obs: 0, n: 0 },
    { label: '20–40%', min: 0.2, max: 0.4, pred: 0, obs: 0, n: 0 },
    { label: '40–60%', min: 0.4, max: 0.6, pred: 0, obs: 0, n: 0 },
    { label: '60–80%', min: 0.6, max: 0.8, pred: 0, obs: 0, n: 0 },
    { label: '80–100%', min: 0.8, max: 1.01, pred: 0, obs: 0, n: 0 },
  ];

  for (const row of rows) {
    const r = calculateRisk({
      scheduledWindowMin: row.windowMin,
      estimatedDelayMin: row.delayMin,
      dataAgeMin: row.dataAgeMin,
      minutesToArrival: row.minutesToArrival,
      preset: row.preset,
    });

    const p = Math.min(1 - 1e-6, Math.max(1e-6, r.pMiss));
    brierSum += (r.pMiss - row.actualMissed) ** 2;
    logLossSum += -(row.actualMissed * Math.log(p) + (1 - row.actualMissed) * Math.log(1 - p));
    absDelayErrSum += Math.abs(
      row.delayMin + r.stalenessAdjustmentMin - row.actualDelayAtTransferMin
    );

    const predictedRisk = r.pMiss >= 0.5;
    if (predictedRisk) {
      alertedCount += 1;
      if (row.actualMissed === 0) falseAlerts += 1;
    }
    if (row.actualMissed === 1) {
      actualMisses += 1;
      if (!predictedRisk) missedRisks += 1;
    }

    const bin = binRanges.find((b) => r.pMiss >= b.min && r.pMiss < b.max) ?? binRanges[4]!;
    bin.pred += r.pMiss;
    bin.obs += row.actualMissed;
    bin.n += 1;
  }

  const reliability: ReliabilityBin[] = binRanges.map((b) => ({
    label: b.label,
    count: b.n,
    meanPredicted: b.n ? Number((b.pred / b.n).toFixed(3)) : 0,
    observedMissRate: b.n ? Number((b.obs / b.n).toFixed(3)) : 0,
  }));

  const report = {
    datasetType: isSynthetic ? 'synthetic_log_normal_stress_benchmark' : 'custom_csv',
    source: csvPath ?? 'Generated deterministic winter-fog benchmark (seed=20261221)',
    note: isSynthetic
      ? 'Synthetic stress benchmark only — NOT historical Indian Railways calibration data.'
      : 'Evaluated against supplied CSV dataset.',
    samples: rows.length,
    brierScore: Number((brierSum / rows.length).toFixed(4)),
    logLoss: Number((logLossSum / rows.length).toFixed(4)),
    arrivalDelayMaeMin: Number((absDelayErrSum / rows.length).toFixed(2)),
    falseAlertRate: alertedCount ? Number((falseAlerts / alertedCount).toFixed(4)) : 0,
    missedRiskRate: actualMisses ? Number((missedRisks / actualMisses).toFixed(4)) : 0,
    reliability,
    generatedAt: new Date().toISOString(),
  };

  const docsDir = resolve(process.cwd(), 'docs');
  mkdirSync(docsDir, { recursive: true });
  writeFileSync(resolve(docsDir, 'validation-report.json'), JSON.stringify(report, null, 2) + '\n');

  console.log(JSON.stringify(report, null, 2));
}

main();
