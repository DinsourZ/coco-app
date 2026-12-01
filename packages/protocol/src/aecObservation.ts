export type AecFrontendMode =
  | 'UNCALIBRATED'
  | 'ALIGNING'
  | 'FILTERED_SOFTWARE'
  | 'REFERENCE_UNAVAILABLE'
  | 'TIMING_INVALID'
  | 'ALIGNMENT_EXPIRED'
  | 'OWNER_REVOKED';

export interface AecFrontendObservation {
  mode: AecFrontendMode;
  domain_revision: number;
  filtered_blocks: number;
  bypassed_blocks: number;
  rejected_calls: number;
  invalidations: number;
  aligned_samples: number;
  max_span_samples: number;
  counters_saturated: boolean;
  source_age_ms: number;
  hardware_acoustic_verified: false;
  full_duplex_enabled: false;
}

export interface AecFrontendReport {
  freshness: 'REPORTED' | 'STALE' | 'UNKNOWN';
  report_age_ms: number | null;
  max_report_age_ms: number | null;
  observation: AecFrontendObservation | null;
  scope: 'SOFTWARE_SAMPLE';
  transit_age_known: false;
}

export interface AecSampleClock {
  wallMs: number;
  monotonicMs: number;
}

export interface TimedAecFrontendReport {
  report: AecFrontendReport;
  requestedAt: AecSampleClock;
  checkedAt: AecSampleClock;
  current: AecFrontendReport;
}

export interface DeviceVoiceTurn {
  turn_id: string;
  transcript: string;
  reply_text: string;
  status: string;
  stage?: string;
  active?: boolean;
  bound_generation?: number | null;
  task_id?: string | null;
  approval_ids?: string[];
  pending_approval_count?: number;
  sentence_streaming?: boolean;
  first_speakable_segment_ms?: number | null;
  audio_dispatched_ms?: number | null;
  audio_id?: string | null;
  audio_sent: boolean;
  tts_segments_dispatched?: number;
  tts_segments_played?: number;
  tts_stream_complete?: boolean;
  tool_calls: number | null;
  started_at: number;
}

export type SpeechDeliveryVerdict =
  | 'COMPLETED_PLAYBACK'
  | 'PARTIAL_DELIVERY'
  | 'SENT_UNCONFIRMED'
  | 'NOT_SENT';

export function classifySpeechDelivery(turn: Pick<
  DeviceVoiceTurn,
  'audio_sent' | 'tts_segments_dispatched' | 'tts_segments_played' | 'tts_stream_complete' | 'status'
>): SpeechDeliveryVerdict {
  const dispatched = turn.tts_segments_dispatched;
  const played = turn.tts_segments_played;
  if (typeof dispatched === 'number' || typeof played === 'number') {
    const d = typeof dispatched === 'number' ? dispatched : 0;
    const p = typeof played === 'number' ? played : 0;
    if (d === 0 && p === 0 && !turn.audio_sent) return 'NOT_SENT';
    if (turn.tts_stream_complete === true && d > 0 && p === d) {
      return 'COMPLETED_PLAYBACK';
    }
    if (p > 0 || d > 0) {
      return 'PARTIAL_DELIVERY';
    }
  }
  if (!turn.audio_sent) return 'NOT_SENT';
  return turn.status === 'completed' ? 'COMPLETED_PLAYBACK' : 'SENT_UNCONFIRMED';
}

const UINT32_MAX = 0xffff_ffff;
const AEC_MODES: readonly AecFrontendMode[] = [
  'UNCALIBRATED',
  'ALIGNING',
  'FILTERED_SOFTWARE',
  'REFERENCE_UNAVAILABLE',
  'TIMING_INVALID',
  'ALIGNMENT_EXPIRED',
  'OWNER_REVOKED',
];
const OBSERVATION_KEYS = [
  'mode',
  'domain_revision',
  'filtered_blocks',
  'bypassed_blocks',
  'rejected_calls',
  'invalidations',
  'aligned_samples',
  'max_span_samples',
  'counters_saturated',
  'source_age_ms',
  'hardware_acoustic_verified',
  'full_duplex_enabled',
] as const;
const REPORT_KEYS = [
  'freshness',
  'report_age_ms',
  'max_report_age_ms',
  'observation',
  'scope',
  'transit_age_known',
] as const;
const COUNTER_KEYS = [
  'filtered_blocks',
  'bypassed_blocks',
  'rejected_calls',
  'invalidations',
] as const;

function exactObject(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  return Object.keys(row).length === keys.length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(row, key))
    ? row
    : null;
}

function integer(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

export function readAecFrontendObservation(value: unknown): AecFrontendObservation | null {
  const row = exactObject(value, OBSERVATION_KEYS);
  if (
    !row ||
    typeof row.mode !== 'string' ||
    !AEC_MODES.includes(row.mode as AecFrontendMode) ||
    !integer(row.domain_revision, 1, UINT32_MAX) ||
    COUNTER_KEYS.some((key) => !integer(row[key], 0, UINT32_MAX)) ||
    !integer(row.max_span_samples, 0, 32_000) ||
    (row.max_span_samples !== 0 && row.max_span_samples < 320) ||
    !integer(row.aligned_samples, 0, row.max_span_samples) ||
    !integer(row.source_age_ms, 0, 250) ||
    typeof row.counters_saturated !== 'boolean' ||
    row.hardware_acoustic_verified !== false ||
    row.full_duplex_enabled !== false
  ) {
    return null;
  }
  if (COUNTER_KEYS.some((key) => row[key] === UINT32_MAX) && !row.counters_saturated) {
    return null;
  }
  if (
    row.mode === 'UNCALIBRATED' &&
    (row.max_span_samples !== 0 || row.filtered_blocks !== 0 || row.aligned_samples !== 0)
  ) {
    return null;
  }
  if (
    row.mode === 'FILTERED_SOFTWARE' &&
    (row.filtered_blocks === 0 || row.aligned_samples === 0 || row.max_span_samples === 0)
  ) {
    return null;
  }
  return Object.fromEntries(
    OBSERVATION_KEYS.map((key) => [key, row[key]]),
  ) as unknown as AecFrontendObservation;
}

export function readAecFrontendReport(value: unknown): AecFrontendReport | null {
  const row = exactObject(value, REPORT_KEYS);
  if (
    !row ||
    typeof row.freshness !== 'string' ||
    !['REPORTED', 'STALE', 'UNKNOWN'].includes(row.freshness) ||
    row.scope !== 'SOFTWARE_SAMPLE' ||
    row.transit_age_known !== false ||
    (row.report_age_ms !== null && !integer(row.report_age_ms, 0)) ||
    (row.max_report_age_ms !== null && !integer(row.max_report_age_ms, 1))
  ) {
    return null;
  }
  const observation =
    row.observation === null ? null : readAecFrontendObservation(row.observation);
  if (row.freshness === 'REPORTED') {
    if (
      !observation ||
      !integer(row.report_age_ms, 0) ||
      !integer(row.max_report_age_ms, 1) ||
      row.report_age_ms > row.max_report_age_ms
    ) {
      return null;
    }
  } else if (row.observation !== null) {
    return null;
  }
  return {
    freshness: row.freshness as AecFrontendReport['freshness'],
    report_age_ms: row.report_age_ms as number | null,
    max_report_age_ms: row.max_report_age_ms as number | null,
    observation,
    scope: 'SOFTWARE_SAMPLE',
    transit_age_known: false,
  };
}

function validClock(clock: AecSampleClock): boolean {
  return [clock.wallMs, clock.monotonicMs].every(
    (v) => Number.isFinite(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER,
  );
}

export function advanceAecFrontendReport(
  sample: TimedAecFrontendReport,
  now: AecSampleClock,
): TimedAecFrontendReport | null {
  const start = sample.requestedAt;
  const prev = sample.checkedAt;
  if (
    ![start, prev, now].every(validClock) ||
    now.wallMs < prev.wallMs ||
    now.monotonicMs < prev.monotonicMs ||
    now.wallMs < start.wallMs ||
    now.monotonicMs < start.monotonicMs
  ) {
    return null;
  }
  const wallElapsed = now.wallMs - start.wallMs;
  const monoElapsed = now.monotonicMs - start.monotonicMs;
  if (Math.abs(wallElapsed - monoElapsed) > 1000) return null;
  const elapsed = Math.ceil(Math.max(wallElapsed, monoElapsed));
  const age = sample.report.report_age_ms === null ? null : sample.report.report_age_ms + elapsed;
  if (age !== null && !integer(age, 0)) return null;
  const stale =
    sample.report.freshness === 'REPORTED' &&
    age !== null &&
    sample.report.max_report_age_ms !== null &&
    age > sample.report.max_report_age_ms;
  const current: AecFrontendReport = {
    ...sample.report,
    report_age_ms: age,
    freshness: stale ? 'STALE' : sample.report.freshness,
    observation: stale ? null : sample.report.observation,
  };
  return {
    ...sample,
    report: stale ? { ...sample.report, freshness: 'STALE', observation: null } : sample.report,
    checkedAt: now,
    current,
  };
}

export function receiveAecFrontendReport(
  value: unknown,
  requestedAt: AecSampleClock,
  receivedAt: AecSampleClock,
): TimedAecFrontendReport | null {
  const report = readAecFrontendReport(value);
  return report
    ? advanceAecFrontendReport(
        { report, requestedAt, checkedAt: requestedAt, current: report },
        receivedAt,
      )
    : null;
}
