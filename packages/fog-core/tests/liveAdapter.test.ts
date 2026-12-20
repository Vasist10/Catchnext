import { describe, expect, it, vi } from 'vitest';
import { LiveAdapter, createHttpLiveFeedFetcher } from '../src/liveAdapter.js';
import type { ObservationRecord } from '../src/types.js';

describe('LiveAdapter', () => {
  it('stores fresh reading and keeps last known on error or null', async () => {
    let mode: 'ok' | 'null' | 'err' = 'ok';
    const adapter = new LiveAdapter('12302', '2026-12-21', async () => {
      if (mode === 'err') throw new Error('rate limited');
      if (mode === 'null') return null;
      return { delayMin: 18, lastStation: 'ETW' };
    });

    expect(adapter.getObservation('2026-12-21T20:30:00+05:30')).toBeNull();

    const r1 = await adapter.refresh('2026-12-21T20:35:00+05:30');
    expect(r1.fetchedFresh).toBe(true);
    expect(r1.observation?.delayMin).toBe(18);
    expect(r1.observation?.source).toBe('live');

    mode = 'err';
    const r2 = await adapter.refresh('2026-12-21T20:50:00+05:30');
    expect(r2.fetchedFresh).toBe(false);
    expect(r2.error).toBe('rate limited');
    // Keeps stale observation so uncertainty widens naturally!
    expect(r2.observation?.observedAt).toBe('2026-12-21T20:35:00+05:30');

    mode = 'null';
    const r3 = await adapter.refresh('2026-12-21T20:55:00+05:30');
    expect(r3.fetchedFresh).toBe(false);
    expect(r3.error).toBe('no_reading_available');
  });

  it('parses invalid delay readings safely', async () => {
    const initial: ObservationRecord = {
      trainKey: '12302#2026-12-21',
      observedAt: '2026-12-21T20:30:00+05:30',
      delayMin: 10,
      source: 'live',
      ttl: 1800000000,
    };
    const adapter = new LiveAdapter(
      '12302',
      '2026-12-21',
      async () => ({ delayMin: Number.NaN }),
      initial
    );
    const res = await adapter.refresh('2026-12-21T20:40:00+05:30');
    expect(res.fetchedFresh).toBe(false);
    expect(res.error).toBe('invalid_delay_reading');
    expect(res.observation?.delayMin).toBe(10);
  });

  it('createHttpLiveFeedFetcher supports template URLs, query URLs, headers, and errors', async () => {
    const mockFetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => ({
      ok: true,
      status: 200,
      json: async () => ({ delay_minutes: 22, currentStation: 'TDL', updatedAt: '2026-12-21T20:40:00+05:30' }),
    })) as unknown as typeof fetch;

    const fetcher = createHttpLiveFeedFetcher({
      endpointUrl: 'https://example.invalid/trains/{trainNo}?d={date}',
      apiKey: 'secret-test',
      apiKeyHeader: 'x-rapidapi-key',
      fetchImpl: mockFetch,
    });
    const reading = await fetcher('12302', '2026-12-21');
    expect(reading).toEqual({
      delayMin: 22,
      lastStation: 'TDL',
      observedAtIso: '2026-12-21T20:40:00+05:30',
    });
    expect(mockFetch).toHaveBeenCalledWith(
      'https://example.invalid/trains/12302?d=2026-12-21',
      expect.objectContaining({
        headers: { accept: 'application/json', 'x-rapidapi-key': 'secret-test' },
      })
    );

    const queryFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ status: 'unknown' }),
    })) as unknown as typeof fetch;
    const f2 = createHttpLiveFeedFetcher({
      endpointUrl: 'https://example.invalid/status',
      fetchImpl: queryFetch,
    });
    expect(await f2('12302', '2026-12-21')).toBeNull();

    const failFetch = vi.fn(async () => ({ ok: false, status: 429 })) as unknown as typeof fetch;
    const f3 = createHttpLiveFeedFetcher({
      endpointUrl: 'https://example.invalid/status',
      fetchImpl: failFetch,
    });
    await expect(f3('12302', '2026-12-21')).rejects.toThrow('Upstream HTTP 429');
  });
});
