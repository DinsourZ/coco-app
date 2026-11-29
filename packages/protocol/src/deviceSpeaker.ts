import { readExactJson } from './exactJson';

export type SpeakerStatusFreshness = 'CURRENT' | 'STALE' | 'UNKNOWN';

export interface DeviceSpeakerStatus {
  device_id: string;
  supported: boolean;
  level: number | null;
  freshness: SpeakerStatusFreshness;
  report_age_s: number | null;
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asLevel(v: unknown): number | null {
  if (typeof v === 'bigint') {
    return v >= 0n && v <= 100n ? Number(v) : null;
  }
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 100 ? v : null;
}

function asNonNegNumber(v: unknown): number | null {
  if (typeof v === 'bigint') {
    return v >= 0n && v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : null;
  }
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
}

export async function readDeviceSpeakerStatus(
  response: Response,
  expectedDeviceId: string,
): Promise<DeviceSpeakerStatus> {
  const raw = await readExactJson(response, 4096);
  const age = isObj(raw) && raw.report_age_s !== null ? asNonNegNumber(raw.report_age_s) : 0;
  if (
    !isObj(raw) ||
    raw.device_id !== expectedDeviceId ||
    typeof raw.supported !== 'boolean' ||
    typeof raw.freshness !== 'string' ||
    !['CURRENT', 'STALE', 'UNKNOWN'].includes(raw.freshness) ||
    age === null
  ) {
    throw new Error('Invalid speaker status response');
  }
  let level: number | null = null;
  if (raw.level !== null) {
    const parsed = asLevel(raw.level);
    if (parsed === null || raw.freshness !== 'CURRENT') {
      throw new Error('Invalid speaker level in status response');
    }
    level = parsed;
  }
  return {
    device_id: expectedDeviceId,
    supported: raw.supported,
    level,
    freshness: raw.freshness as SpeakerStatusFreshness,
    report_age_s: raw.report_age_s === null ? null : age,
  };
}
