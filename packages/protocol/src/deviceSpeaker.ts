import { readControlContext, type ControlContext } from './controlContext';
import { readExactJson } from './exactJson';

export type SpeakerStatusFreshness = 'CURRENT' | 'STALE' | 'UNKNOWN';

export interface DeviceSpeakerStatus {
  device_id: string;
  supported: boolean;
  level: number | null;
  freshness: SpeakerStatusFreshness;
  report_age_s: number | null;
  max_report_age_s?: number | null;
  control_session_id?: string | null;
  connection_generation?: number | null;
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
  expectedContext?: ControlContext,
): Promise<DeviceSpeakerStatus> {
  const raw = await readExactJson(response, 4096);
  const age =
    isObj(raw) && raw.report_age_s !== null && raw.report_age_s !== undefined
      ? asNonNegNumber(raw.report_age_s)
      : 0;
  const maxAge =
    isObj(raw) && raw.max_report_age_s !== null && raw.max_report_age_s !== undefined
      ? asNonNegNumber(raw.max_report_age_s)
      : null;
  if (
    !isObj(raw) ||
    raw.device_id !== expectedDeviceId ||
    typeof raw.supported !== 'boolean' ||
    typeof raw.freshness !== 'string' ||
    !['CURRENT', 'STALE', 'UNKNOWN'].includes(raw.freshness) ||
    age === null ||
    (raw.max_report_age_s !== undefined && raw.max_report_age_s !== null && (maxAge === null || maxAge <= 0)) ||
    (raw.freshness === 'CURRENT' &&
      maxAge !== null &&
      (raw.report_age_s === null || age > maxAge))
  ) {
    throw new Error('Invalid speaker status response');
  }

  const genVal =
    typeof raw.connection_generation === 'bigint'
      ? Number(raw.connection_generation)
      : raw.connection_generation;
  if (expectedContext) {
    const parsedCtx = readControlContext({
      control_session_id: raw.control_session_id,
      connection_generation: genVal,
    });
    if (
      !parsedCtx ||
      parsedCtx.control_session_id !== expectedContext.control_session_id ||
      parsedCtx.connection_generation !== expectedContext.connection_generation
    ) {
      throw new Error('Device connection changed. Refresh device status.');
    }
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
    ...(raw.max_report_age_s !== undefined ? { max_report_age_s: maxAge } : {}),
    ...(typeof raw.control_session_id === 'string' || raw.control_session_id === null
      ? { control_session_id: raw.control_session_id }
      : {}),
    ...(typeof genVal === 'number' || genVal === null
      ? { connection_generation: genVal as number | null }
      : {}),
  };
}
