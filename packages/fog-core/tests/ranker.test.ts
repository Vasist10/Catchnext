import { describe, expect, it } from 'vitest';
import { rankBackups } from '../src/ranker.js';
import type { TimetableItem } from '../src/types.js';

const fixture: TimetableItem[] = [
  {
    stationDate: 'CNB#2026-12-21',
    schedDep: '2026-12-21T19:10:00+05:30',
    trainNo: '90002',
    name: 'Original Leg 2',
    platform: '4',
    stopsAfter: ['FTP', 'PRYJ'],
  },
  {
    stationDate: 'CNB#2026-12-21',
    schedDep: '2026-12-21T19:12:00+05:30',
    trainNo: '90003',
    name: 'Wrong Destination',
    platform: '6',
    stopsAfter: ['FTP'],
  },
  {
    stationDate: 'CNB#2026-12-21',
    schedDep: '2026-12-21T19:14:00+05:30',
    trainNo: '90003B',
    name: 'Too Tight Backup',
    platform: '7',
    stopsAfter: ['PRYJ'],
  },
  {
    stationDate: 'CNB#2026-12-21',
    schedDep: '2026-12-21T19:55:00+05:30',
    trainNo: '90004',
    name: 'Prayag Rajdhani Link',
    platform: '3',
    stopsAfter: ['FTP', 'PRYJ'],
  },
  {
    stationDate: 'CNB#2026-12-21',
    schedDep: '2026-12-21T20:15:00+05:30',
    trainNo: '90005',
    name: 'Ganga Yamuna SF',
    platform: '2',
    stopsAfter: ['PRYJ'],
  },
  {
    stationDate: 'CNB#2026-12-21',
    schedDep: '2026-12-21T20:40:00+05:30',
    trainNo: '90007',
    name: 'Vindhyachal Exp',
    platform: '5',
    stopsAfter: ['PRYJ'],
  },
];

describe('fallback ranker', () => {
  it('picks earliest candidate with P(catch) >= 0.80, skipping original leg 2 and non-matching stops', () => {
    const res = rankBackups({
      leg1SchedArrIso: '2026-12-21T18:40:00+05:30',
      estimatedDelayMin: 20,
      dataAgeMin: 4,
      nowIso: '2026-12-21T17:50:00+05:30',
      originalLeg2TrainNo: '90002',
      originalLeg2SchedDepIso: '2026-12-21T19:10:00+05:30',
      destination: 'PRYJ',
      preset: 'standard',
      candidates: fixture,
    });
    expect(res.nextService).not.toBeNull();
    expect(res.nextService?.trainNo).toBe('90004');
    expect(res.nextService?.waitMin).toBe(45);
    expect(res.nextService?.pCatch).toBeGreaterThanOrEqual(0.8);
    expect(res.backups.length).toBeLessThanOrEqual(3);
    expect(res.backups.some((b) => b.trainNo === '90002')).toBe(false);
    expect(res.backups.some((b) => b.trainNo === '90003')).toBe(false);
  });

  it('falls back to highest P(catch) when no candidate reaches 0.80', () => {
    const tightOnly: TimetableItem[] = [
      {
        stationDate: 'CNB#2026-12-21',
        schedDep: '2026-12-21T19:20:00+05:30',
        trainNo: '90020',
        platform: '1',
        stopsAfter: ['PRYJ'],
      },
      {
        stationDate: 'CNB#2026-12-21',
        schedDep: '2026-12-21T19:26:00+05:30',
        trainNo: '90021',
        platform: '2',
        stopsAfter: ['PRYJ'],
      },
    ];
    const res = rankBackups({
      leg1SchedArrIso: '2026-12-21T18:40:00+05:30',
      estimatedDelayMin: 35,
      dataAgeMin: 4,
      nowIso: '2026-12-21T17:50:00+05:30',
      originalLeg2TrainNo: '90002',
      originalLeg2SchedDepIso: '2026-12-21T19:10:00+05:30',
      destination: 'PRYJ',
      preset: 'standard',
      candidates: tightOnly,
    });
    expect(res.nextService?.trainNo).toBe('90021');
    expect(res.nextService!.pCatch).toBeLessThan(0.8);
  });

  it('returns null nextService and empty backups when window is empty', () => {
    const res = rankBackups({
      leg1SchedArrIso: '2026-12-21T18:40:00+05:30',
      estimatedDelayMin: 20,
      dataAgeMin: 4,
      nowIso: '2026-12-21T17:50:00+05:30',
      originalLeg2TrainNo: '90002',
      originalLeg2SchedDepIso: '2026-12-21T19:10:00+05:30',
      destination: 'UNKNOWN',
      preset: 'standard',
      candidates: fixture,
    });
    expect(res.nextService).toBeNull();
    expect(res.backups).toEqual([]);
  });

  it('accounts for candidate backup delay observations when present', () => {
    const res = rankBackups({
      leg1SchedArrIso: '2026-12-21T18:40:00+05:30',
      estimatedDelayMin: 20,
      dataAgeMin: 4,
      nowIso: '2026-12-21T17:50:00+05:30',
      originalLeg2TrainNo: '90002',
      originalLeg2SchedDepIso: '2026-12-21T19:10:00+05:30',
      destination: 'PRYJ',
      preset: 'standard',
      candidates: fixture,
      candidateObservations: {
        '90003B': {
          trainKey: '90003B#2026-12-21',
          observedAt: '2026-12-21T17:46:00+05:30',
          delayMin: 45,
          source: 'live',
          ttl: 9999999999,
        },
      },
    });
    expect(res.nextService?.trainNo).toBe('90003B');
  });
});
