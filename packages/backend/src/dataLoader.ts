import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CorridorData, ScenarioDefinition, TimetableItem } from '@fog-mode/core';

export interface LoadedStaticData {
  corridor: CorridorData;
  timetable: TimetableItem[];
  scenarios: ScenarioDefinition[];
  scenarioMap: Map<string, ScenarioDefinition>;
  stationMap: Map<string, { code: string; name: string; walkAddOnMin: number }>;
}

function findDataDir(): string {
  const candidates = [
    process.env.FOG_DATA_DIR,
    resolve(process.cwd(), 'data'),
    resolve(import.meta.dirname, '../../../data'),
    resolve(import.meta.dirname, '../data'),
    '/var/task/data',
  ].filter((p): p is string => Boolean(p));

  for (const dir of candidates) {
    if (existsSync(resolve(dir, 'corridor.json'))) {
      return dir;
    }
  }
  throw new Error(`Could not locate Fog Mode data directory. Checked: ${candidates.join(', ')}`);
}

let cached: LoadedStaticData | null = null;

export function loadStaticData(forceReload = false): LoadedStaticData {
  if (cached && !forceReload) return cached;

  const dataDir = findDataDir();
  const corridor = JSON.parse(readFileSync(resolve(dataDir, 'corridor.json'), 'utf8')) as CorridorData;
  const timetable = JSON.parse(readFileSync(resolve(dataDir, 'timetable.json'), 'utf8')) as TimetableItem[];

  const scenariosDir = resolve(dataDir, 'scenarios');
  const scenarioFiles = readdirSync(scenariosDir)
    .filter((f) => f.endsWith('.json'))
    .sort();
  const scenarios = scenarioFiles.map(
    (f) => JSON.parse(readFileSync(resolve(scenariosDir, f), 'utf8')) as ScenarioDefinition
  );

  const scenarioMap = new Map(scenarios.map((s) => [s.id, s]));
  const stationMap = new Map(corridor.stations.map((s) => [s.code.toUpperCase(), s]));

  cached = { corridor, timetable, scenarios, scenarioMap, stationMap };
  return cached;
}
