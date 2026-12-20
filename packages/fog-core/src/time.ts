const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const MS_PER_MIN = 60 * 1000;

export function parseIsoToEpochMs(iso: string): number {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) {
    throw new Error(`Invalid ISO timestamp: ${iso}`);
  }
  return ms;
}

export function isoToEpochMinutes(iso: string): number {
  return parseIsoToEpochMs(iso) / MS_PER_MIN;
}

export function epochMsToIstIso(epochMs: number): string {
  const shifted = new Date(epochMs + IST_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  const hour = String(shifted.getUTCHours()).padStart(2, '0');
  const min = String(shifted.getUTCMinutes()).padStart(2, '0');
  const sec = String(shifted.getUTCSeconds()).padStart(2, '0');
  return `${year}-${month}-${day}T${hour}:${min}:${sec}+05:30`;
}

export function addMinutesIso(iso: string, minutes: number): string {
  return epochMsToIstIso(parseIsoToEpochMs(iso) + minutes * MS_PER_MIN);
}

export function diffMinutes(laterIso: string, earlierIso: string): number {
  return (parseIsoToEpochMs(laterIso) - parseIsoToEpochMs(earlierIso)) / MS_PER_MIN;
}

export function formatTimeHHMM(iso: string): string {
  const ms = parseIsoToEpochMs(iso);
  const shifted = new Date(ms + IST_OFFSET_MS);
  const hour = String(shifted.getUTCHours()).padStart(2, '0');
  const min = String(shifted.getUTCMinutes()).padStart(2, '0');
  return `${hour}:${min}`;
}

export function normalizeToIstIso(date: string, timeOrIso: string): string {
  if (/^\d{2}:\d{2}$/.test(timeOrIso)) {
    return `${date}T${timeOrIso}:00+05:30`;
  }
  if (/^\d{2}:\d{2}:\d{2}$/.test(timeOrIso)) {
    return `${date}T${timeOrIso}+05:30`;
  }
  return epochMsToIstIso(parseIsoToEpochMs(timeOrIso));
}

export function buildLiveTrainKey(trainNo: string, date: string): string {
  return `${trainNo}#${date}`;
}

export function buildReplayTrainKey(tripId: string, trainNo: string): string {
  return `replay#${tripId}#${trainNo}`;
}

export function buildStationDateKey(stationCode: string, date: string): string {
  return `${stationCode.toUpperCase()}#${date}`;
}

export function buildBackupKey(trainNo: string, schedDepIso: string): string {
  return `${trainNo}#${schedDepIso.slice(0, 16)}`;
}

export function buildAlertSortKey(createdAtIso: string, seq: number): string {
  return `${createdAtIso}#${String(seq).padStart(6, '0')}`;
}
