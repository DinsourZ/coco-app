import { readTaskInteraction, type TaskInteraction } from './taskInteraction';
import type { GovernanceAuditEvent } from './types';

export interface MicrophonePrivacyRequest {
  request_id: string;
  muted: boolean;
  accepted_at: number;
  delivery: 'pending' | 'sent' | 'offline' | 'busy' | 'disabled' | 'interrupted';
  state: 'ACCEPTED' | 'APPLIED' | 'EXPIRED';
  generation: number;
}

export interface MicrophonePrivacy {
  schema_version: 1;
  device_id: string;
  policy: 'EXPLICIT_CURRENT_CONNECTION';
  generation: number | null;
  source: 'REAL_DEVICE' | 'SIMULATION' | 'OFFLINE' | 'UNKNOWN';
  report_freshness: 'CURRENT' | 'STALE' | 'UNKNOWN';
  valid_for_ms: number;
  backend_capture_allowed: boolean;
  reason: string;
  device_muted: boolean | null;
  device_confirmation: boolean;
  capture_owned: boolean | null;
  wake_permitted: boolean;
  last_known_muted: boolean | null;
  last_known_at: number | null;
  automatic_unmute: false;
  physical_microphone_power_verified: false;
  request: MicrophonePrivacyRequest | null;
}

export interface MicrophoneControlReceipt {
  schema_version: 1;
  device_id: string;
  requested_muted: boolean;
  generation: number;
  request_id?: string;
  control_delivery: 'sent' | 'offline' | 'busy' | 'disabled' | 'interrupted';
  device_application_confirmed: false;
  automatic_session_resume: false;
  physical_microphone_disabled_confirmed: false;
  privacy?: MicrophonePrivacy | null;
}

export interface VoiceTaskPhaseEvent {
  sequence: number;
  phase: string;
  elapsed_ms: number | null;
}

export interface VoiceTaskSnapshot extends TaskInteraction {
  task: {
    task_id: string;
    status: string;
    error_category: string | null;
    voice: {
      schema_version: 1;
      device_id: string;
      generation: number;
      capture_id: string;
      interaction_id: string;
      voice_trace_id: string;
      conversation_id: string | null;
      session_id?: string | null;
      phase: string;
      provider: string | null;
      audio_sent: boolean;
      playback_observed: boolean;
      model_started: boolean;
      truncated: boolean;
      audio_ids: string[];
      tts_ids: string[];
      approval_ids: string[];
      tool_call_ids: string[];
      model_request_ids: string[];
      phases: VoiceTaskPhaseEvent[];
      metrics: Record<string, number | null>;
    };
  };
  automatic_audio_replay: false;
}

export interface VoiceConversationSummary {
  conversation_id: string;
  device_id: string;
  created_at: number;
  updated_at: number;
  turns: number;
  utterances: number;
  language: string | null;
  shared_chat?: {
    conversation_id: string;
    pairs: number;
    status: 'READY' | 'RECONFIRM_REQUIRED';
  };
}

export interface VoiceConversationHandoff {
  device_id: string;
  reset: true;
  conversation: VoiceConversationSummary;
  cancelled_turn: boolean;
  discarded_captures: number;
  audio_cancel_requested: number;
  device_notice: 'not_needed' | 'sent' | 'unconfirmed';
  continued_from?: string;
  imported_pairs?: number;
}

export interface OtaDownloadProgress {
  pass: 1 | 2;
  expected_bytes: number;
  received_bytes: number;
  source: 'OTA_SOURCE_READ';
}

export interface OtaDeviceObservation {
  source: 'CURRENT_DEVICE_REPORT' | 'UNAVAILABLE';
  generation: number;
  age_ms: number | null;
  physical_verified: false;
  observation: null | {
    boot_status: string;
    operation_id: string | null;
    context: null | {
      transaction_id: string;
      package_id: string;
      envelope_sha256: string;
      app_sha256: string;
      boot_phase: string;
      rollback_observed: boolean;
    };
    receive: {
      state: string;
      phase: string;
      result: string;
      transaction_id: string;
      activation_window_ms: number | null;
      download?: OtaDownloadProgress | null;
    };
  };
}

export interface OtaOperationSummary {
  id: string;
  device_id: string;
  task_id: string;
  release_id: string;
  generation: number;
  phase: string;
  transaction_id: string;
  envelope_sha256: string;
  image_sha256: string;
  prepare_approval: string | null;
  activate_approval: string | null;
  error: string | null;
  task: { status: string } | null;
  physical_verified: false;
  automatic_replay: false;
  authorization: Record<
    'prepare' | 'activate',
    { status: string; usable: boolean; expires_at: number | null }
  >;
  device: OtaDeviceObservation;
}

export interface OtaOperatorState {
  enabled: boolean;
  real_device_writes_enabled: boolean;
  automatic_replay: false;
  latest: OtaOperationSummary | null;
  device: OtaDeviceObservation;
}

export interface GovernanceMemoryLog {
  schema_version: 1;
  scope: 'PROCESS_LIFETIME';
  history_complete: false;
  persistence: 'bounded_memory';
  chain_valid: boolean;
  retained_count: number;
  evicted_count: number;
  durable_write_unconfirmed_count: number;
  retained_unconfirmed_count: number;
  counter_saturated: boolean;
  observations: Array<{
    event: GovernanceAuditEvent;
    persistence_state: 'UNCONFIGURED' | 'DURABLE_WRITE_UNCONFIRMED';
  }>;
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asNum(v: unknown): number | null {
  if (typeof v === 'bigint') {
    if (v < BigInt(Number.MIN_SAFE_INTEGER) || v > BigInt(Number.MAX_SAFE_INTEGER)) {
      return null;
    }
    return Number(v);
  }
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function asSafeInt(v: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): number | null {
  const n = asNum(v);
  return n !== null && Number.isSafeInteger(n) && n >= min && n <= max ? n : null;
}

function asEpoch(v: unknown): number | null {
  const n = asNum(v);
  return n !== null && n >= 0 && n <= 253_402_300_799 ? n : null;
}

export function validVoiceConversationId(id: unknown): id is string {
  return typeof id === 'string' && /^conv-[0-9a-f]{16}$/.test(id);
}

export function readMicrophonePrivacy(raw: unknown, deviceId: string): MicrophonePrivacy {
  const fail = (): never => {
    throw new Error('Invalid microphone privacy observation');
  };
  if (!isObj(raw)) return fail();
  if (
    asSafeInt(raw.schema_version, 1, 1) !== 1 ||
    raw.device_id !== deviceId ||
    raw.policy !== 'EXPLICIT_CURRENT_CONNECTION' ||
    !['REAL_DEVICE', 'SIMULATION', 'OFFLINE', 'UNKNOWN'].includes(String(raw.source)) ||
    !['CURRENT', 'STALE', 'UNKNOWN'].includes(String(raw.report_freshness)) ||
    typeof raw.reason !== 'string' ||
    !/^[A-Z][A-Z0-9_]{0,63}$/.test(raw.reason) ||
    raw.automatic_unmute !== false ||
    raw.physical_microphone_power_verified !== false
  ) {
    return fail();
  }
  const generation = raw.generation === null ? null : asSafeInt(raw.generation, 1);
  if (raw.generation !== null && generation === null) return fail();
  const validForMs = asSafeInt(raw.valid_for_ms, 0, 20_000);
  if (validForMs === null) return fail();
  if (
    (raw.device_muted !== null && typeof raw.device_muted !== 'boolean') ||
    typeof raw.device_confirmation !== 'boolean' ||
    typeof raw.backend_capture_allowed !== 'boolean' ||
    typeof raw.wake_permitted !== 'boolean' ||
    (raw.capture_owned !== null && typeof raw.capture_owned !== 'boolean') ||
    (raw.last_known_muted !== null && typeof raw.last_known_muted !== 'boolean')
  ) {
    return fail();
  }
  const muted = raw.device_muted as boolean | null;
  const confirmed = raw.device_confirmation;
  const allowed = raw.backend_capture_allowed;
  const wake = raw.wake_permitted;
  if (
    (confirmed && (raw.report_freshness !== 'CURRENT' || generation === null || muted === null)) ||
    (allowed && (!confirmed || muted !== false)) ||
    (wake && !allowed) ||
    (raw.report_freshness !== 'CURRENT' && muted !== null)
  ) {
    return fail();
  }
  const lastKnownAt = raw.last_known_at === null ? null : asEpoch(raw.last_known_at);
  if (raw.last_known_at !== null && lastKnownAt === null) return fail();

  let request: MicrophonePrivacyRequest | null = null;
  if (raw.request !== null) {
    if (!isObj(raw.request)) return fail();
    const r = raw.request;
    const reqGen = asSafeInt(r.generation, 1);
    const acceptedAt = asEpoch(r.accepted_at);
    if (
      typeof r.request_id !== 'string' ||
      !/^[0-9a-f]{32}$/.test(r.request_id) ||
      typeof r.muted !== 'boolean' ||
      acceptedAt === null ||
      reqGen === null ||
      !['pending', 'sent', 'offline', 'busy', 'disabled', 'interrupted'].includes(
        String(r.delivery),
      ) ||
      !['ACCEPTED', 'APPLIED', 'EXPIRED'].includes(String(r.state))
    ) {
      return fail();
    }
    request = {
      request_id: r.request_id,
      muted: r.muted,
      accepted_at: acceptedAt,
      delivery: r.delivery as MicrophonePrivacyRequest['delivery'],
      state: r.state as MicrophonePrivacyRequest['state'],
      generation: reqGen,
    };
    if (allowed && (request.state !== 'APPLIED' || request.muted || request.generation !== generation)) {
      return fail();
    }
  }

  return {
    schema_version: 1,
    device_id: deviceId,
    policy: 'EXPLICIT_CURRENT_CONNECTION',
    generation,
    source: raw.source as MicrophonePrivacy['source'],
    report_freshness: raw.report_freshness as MicrophonePrivacy['report_freshness'],
    valid_for_ms: validForMs,
    backend_capture_allowed: allowed,
    reason: raw.reason,
    device_muted: muted,
    device_confirmation: confirmed,
    capture_owned: raw.capture_owned as boolean | null,
    wake_permitted: wake,
    last_known_muted: raw.last_known_muted as boolean | null,
    last_known_at: lastKnownAt,
    automatic_unmute: false,
    physical_microphone_power_verified: false,
    request,
  };
}

export function readMicrophoneControl(
  raw: unknown,
  deviceId: string,
  muted: boolean,
  generation: number,
): MicrophoneControlReceipt {
  const fail = (): never => {
    throw new Error('Invalid microphone control response');
  };
  if (!isObj(raw)) return fail();
  if (
    asSafeInt(raw.schema_version, 1, 1) !== 1 ||
    raw.device_id !== deviceId ||
    raw.requested_muted !== muted ||
    asSafeInt(raw.generation, 1) !== generation ||
    !['sent', 'offline', 'busy', 'disabled', 'interrupted'].includes(
      String(raw.control_delivery),
    ) ||
    raw.device_application_confirmed !== false ||
    raw.automatic_session_resume !== false ||
    raw.physical_microphone_disabled_confirmed !== false
  ) {
    return fail();
  }
  if (
    raw.request_id !== undefined &&
    (typeof raw.request_id !== 'string' || !/^[0-9a-f]{32}$/.test(raw.request_id))
  ) {
    return fail();
  }
  let privacy: MicrophonePrivacy | null | undefined;
  if (raw.privacy !== undefined) {
    if (raw.privacy === null) {
      privacy = null;
    } else {
      privacy = readMicrophonePrivacy(raw.privacy, deviceId);
      if (
        privacy.generation !== generation ||
        (raw.request_id !== undefined && privacy.request?.request_id !== raw.request_id) ||
        privacy.request?.muted !== muted
      ) {
        return fail();
      }
    }
  }
  return {
    schema_version: 1,
    device_id: deviceId,
    requested_muted: muted,
    generation,
    ...(typeof raw.request_id === 'string' ? { request_id: raw.request_id } : {}),
    control_delivery: raw.control_delivery as MicrophoneControlReceipt['control_delivery'],
    device_application_confirmed: false,
    automatic_session_resume: false,
    physical_microphone_disabled_confirmed: false,
    ...(privacy !== undefined ? { privacy } : {}),
  };
}

const VOICE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const VOICE_PHASES = new Set([
  'received',
  'capture',
  'asr',
  'llm',
  'tts',
  'playback',
  'cancelled',
  'waiting_approval',
]);
const VOICE_METRIC_KEYS = new Set([
  'asr_ms',
  'llm_ms',
  'tts_ms',
  'total_ms',
  'llm_first_token_ms',
  'tts_first_audio_ms',
  'first_speakable_segment_ms',
  'audio_dispatch_ms',
  'sentence_queue_peak',
  'audio_queue_peak',
  'cancel_ms',
]);

export function readVoiceTask(raw: unknown, taskId: string): VoiceTaskSnapshot {
  const interaction = readTaskInteraction(raw, taskId);
  if (
    !isObj(raw) ||
    raw.automatic_audio_replay !== false ||
    !isObj(raw.task) ||
    !isObj(raw.task.voice)
  ) {
    throw new Error('Voice task unavailable');
  }
  const task = raw.task;
  const voice = task.voice;
  if (
    voice.session_id !== undefined &&
    voice.session_id !== null &&
    (typeof voice.session_id !== 'string' || !/^[0-9a-f]{32}$/.test(voice.session_id))
  ) {
    throw new Error('Invalid voice session correlation');
  }
  const generation = asSafeInt(voice.generation, 1);
  if (
    task.task_id !== taskId ||
    task.kind !== 'voice' ||
    task.status !== interaction.request_status ||
    (task.error_category !== null &&
      (typeof task.error_category !== 'string' || task.error_category.length > 120)) ||
    asSafeInt(voice.schema_version, 1, 1) !== 1 ||
    typeof voice.device_id !== 'string' ||
    !VOICE_ID_RE.test(voice.device_id) ||
    typeof voice.capture_id !== 'string' ||
    !VOICE_ID_RE.test(voice.capture_id) ||
    typeof voice.voice_trace_id !== 'string' ||
    !VOICE_ID_RE.test(voice.voice_trace_id) ||
    typeof voice.interaction_id !== 'string' ||
    !/^[0-9a-f]{32}$/.test(voice.interaction_id) ||
    generation === null ||
    (voice.conversation_id !== null &&
      (typeof voice.conversation_id !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(voice.conversation_id))) ||
    (voice.provider !== null &&
      (typeof voice.provider !== 'string' || !VOICE_ID_RE.test(voice.provider))) ||
    !VOICE_PHASES.has(String(voice.phase))
  ) {
    throw new Error('Voice correlation unavailable');
  }
  for (const b of ['audio_sent', 'playback_observed', 'model_started', 'truncated'] as const) {
    if (typeof voice[b] !== 'boolean') throw new Error('Voice observation unavailable');
  }
  const readRefList = (field: string): string[] => {
    const arr = voice[field];
    if (
      !Array.isArray(arr) ||
      arr.length > 16 ||
      !arr.every((x) => typeof x === 'string' && VOICE_ID_RE.test(x))
    ) {
      throw new Error('Voice references unavailable');
    }
    return arr as string[];
  };
  const audioIds = readRefList('audio_ids');
  const ttsIds = readRefList('tts_ids');
  const approvalIds = readRefList('approval_ids');
  const toolCallIds = readRefList('tool_call_ids');
  const modelRequestIds = readRefList('model_request_ids');

  if (!isObj(voice.metrics)) throw new Error('Voice metrics unavailable');
  const metrics: Record<string, number | null> = {};
  for (const [k, v] of Object.entries(voice.metrics)) {
    if (!VOICE_METRIC_KEYS.has(k)) throw new Error('Voice metrics unavailable');
    if (v === null) {
      metrics[k] = null;
    } else {
      const n = asNum(v);
      if (n === null || n < 0) throw new Error('Voice metrics unavailable');
      metrics[k] = n;
    }
  }
  const rawPhases = voice.phases ?? [];
  if (!Array.isArray(rawPhases) || rawPhases.length > 16) {
    throw new Error('Voice timeline unavailable');
  }
  const phases: VoiceTaskPhaseEvent[] = rawPhases.map((ev, idx) => {
    if (
      !isObj(ev) ||
      asSafeInt(ev.sequence, 1, 16) !== idx + 1 ||
      typeof ev.phase !== 'string' ||
      !VOICE_PHASES.has(ev.phase)
    ) {
      throw new Error('Voice phase unavailable');
    }
    const elapsed = ev.elapsed_ms === null ? null : asNum(ev.elapsed_ms);
    if (ev.elapsed_ms !== null && (elapsed === null || elapsed < 0)) {
      throw new Error('Voice phase unavailable');
    }
    return { sequence: idx + 1, phase: ev.phase, elapsed_ms: elapsed };
  });

  return {
    ...interaction,
    task: {
      task_id: taskId,
      status: String(task.status),
      error_category: task.error_category as string | null,
      voice: {
        schema_version: 1,
        device_id: voice.device_id,
        generation,
        capture_id: voice.capture_id,
        interaction_id: voice.interaction_id,
        voice_trace_id: voice.voice_trace_id,
        conversation_id: voice.conversation_id as string | null,
        ...(voice.session_id !== undefined
          ? { session_id: voice.session_id as string | null }
          : {}),
        phase: String(voice.phase),
        provider: voice.provider as string | null,
        audio_sent: voice.audio_sent as boolean,
        playback_observed: voice.playback_observed as boolean,
        model_started: voice.model_started as boolean,
        truncated: voice.truncated as boolean,
        audio_ids: audioIds,
        tts_ids: ttsIds,
        approval_ids: approvalIds,
        tool_call_ids: toolCallIds,
        model_request_ids: modelRequestIds,
        phases,
        metrics,
      },
    },
    automatic_audio_replay: false,
  };
}

export function readVoiceConversationHandoff(
  raw: unknown,
  deviceId: string,
  previousId: string | null,
  shared?: { id: string; maxPairs: number },
): VoiceConversationHandoff {
  const fail = (): never => {
    throw new Error('Invalid voice conversation handoff response');
  };
  if (!isObj(raw) || !isObj(raw.conversation)) return fail();
  const conv = raw.conversation;
  const pairs = shared ? asSafeInt(raw.imported_pairs, 1, Math.min(4, shared.maxPairs)) : 0;
  if (pairs === null) return fail();
  if (shared) {
    if (!isObj(conv.shared_chat)) return fail();
    if (
      raw.continued_from !== shared.id ||
      conv.shared_chat.conversation_id !== shared.id ||
      asSafeInt(conv.shared_chat.pairs, 1, 4) !== pairs ||
      conv.shared_chat.status !== 'READY'
    ) {
      return fail();
    }
  }
  const createdAt = asEpoch(conv.created_at);
  const updatedAt = asEpoch(conv.updated_at);
  const discarded = asSafeInt(raw.discarded_captures, 0, 4096);
  const audioCancelled = asSafeInt(raw.audio_cancel_requested, 0, 4096);
  if (
    raw.device_id !== deviceId ||
    raw.reset !== true ||
    conv.device_id !== deviceId ||
    !validVoiceConversationId(conv.conversation_id) ||
    conv.conversation_id === previousId ||
    asSafeInt(conv.turns, 0, 8) !== pairs * 2 ||
    asSafeInt(conv.utterances, 0, 0) !== 0 ||
    conv.language !== null ||
    createdAt === null ||
    updatedAt === null ||
    discarded === null ||
    audioCancelled === null ||
    typeof raw.cancelled_turn !== 'boolean' ||
    !['not_needed', 'sent', 'unconfirmed'].includes(String(raw.device_notice))
  ) {
    return fail();
  }
  return {
    device_id: deviceId,
    reset: true,
    conversation: {
      device_id: deviceId,
      conversation_id: conv.conversation_id,
      created_at: createdAt,
      updated_at: updatedAt,
      turns: pairs * 2,
      utterances: 0,
      language: null,
      ...(shared
        ? {
            shared_chat: {
              conversation_id: shared.id,
              pairs,
              status: 'READY' as const,
            },
          }
        : {}),
    },
    cancelled_turn: raw.cancelled_turn,
    discarded_captures: discarded,
    audio_cancel_requested: audioCancelled,
    device_notice: raw.device_notice as VoiceConversationHandoff['device_notice'],
    ...(shared ? { continued_from: shared.id, imported_pairs: pairs } : {}),
  };
}

function parseOtaDeviceObservation(raw: unknown): OtaDeviceObservation {
  if (!isObj(raw)) throw new Error('Invalid OTA device observation');
  const gen = asSafeInt(raw.generation, 0);
  if (
    !['CURRENT_DEVICE_REPORT', 'UNAVAILABLE'].includes(String(raw.source)) ||
    raw.physical_verified !== false ||
    gen === null
  ) {
    throw new Error('Invalid OTA device observation');
  }
  if (raw.source === 'UNAVAILABLE') {
    if (raw.observation !== null || raw.age_ms !== null) {
      throw new Error('Invalid OTA device observation');
    }
    return {
      source: 'UNAVAILABLE',
      generation: gen,
      age_ms: null,
      physical_verified: false,
      observation: null,
    };
  }
  const ageMs = asSafeInt(raw.age_ms, 0, 10_000);
  if (ageMs === null || !isObj(raw.observation) || !isObj(raw.observation.receive)) {
    throw new Error('Invalid current OTA observation');
  }
  const obs = raw.observation;
  const rx = obs.receive;
  if (
    typeof obs.boot_status !== 'string' ||
    (obs.operation_id !== null &&
      (typeof obs.operation_id !== 'string' || !/^[0-9a-f]{32}$/.test(obs.operation_id))) ||
    typeof rx.state !== 'string' ||
    typeof rx.phase !== 'string' ||
    typeof rx.result !== 'string' ||
    typeof rx.transaction_id !== 'string'
  ) {
    throw new Error('Invalid current OTA observation');
  }
  let context: NonNullable<OtaDeviceObservation['observation']>['context'] = null;
  if (obs.context !== null) {
    if (!isObj(obs.context)) throw new Error('Invalid OTA release identity');
    const c = obs.context;
    if (
      typeof c.transaction_id !== 'string' ||
      typeof c.envelope_sha256 !== 'string' ||
      typeof c.app_sha256 !== 'string' ||
      ![c.transaction_id, c.envelope_sha256, c.app_sha256].every((x) => /^[0-9a-f]{64}$/.test(x)) ||
      typeof c.package_id !== 'string' ||
      typeof c.boot_phase !== 'string' ||
      typeof c.rollback_observed !== 'boolean'
    ) {
      throw new Error('Invalid OTA release identity');
    }
    context = {
      transaction_id: c.transaction_id,
      package_id: c.package_id,
      envelope_sha256: c.envelope_sha256,
      app_sha256: c.app_sha256,
      boot_phase: c.boot_phase,
      rollback_observed: c.rollback_observed,
    };
  }
  let download: OtaDownloadProgress | null | undefined;
  if (rx.download !== undefined) {
    if (rx.download === null) {
      download = null;
    } else {
      if (!isObj(rx.download)) throw new Error('Invalid OTA download progress');
      const pass = asSafeInt(rx.download.pass, 1, 2);
      const expected = asSafeInt(rx.download.expected_bytes, 1, 16 * 1024 * 1024);
      const received =
        expected !== null ? asSafeInt(rx.download.received_bytes, 0, expected) : null;
      if (
        rx.download.source !== 'OTA_SOURCE_READ' ||
        pass === null ||
        expected === null ||
        received === null
      ) {
        throw new Error('Invalid OTA download progress');
      }
      download = {
        pass: pass as 1 | 2,
        expected_bytes: expected,
        received_bytes: received,
        source: 'OTA_SOURCE_READ',
      };
    }
  }
  const actWin =
    rx.activation_window_ms === undefined || rx.activation_window_ms === null
      ? null
      : asSafeInt(rx.activation_window_ms, 0, 600_000);
  if (
    rx.activation_window_ms !== undefined &&
    rx.activation_window_ms !== null &&
    actWin === null
  ) {
    throw new Error('Invalid current OTA observation');
  }
  return {
    source: 'CURRENT_DEVICE_REPORT',
    generation: gen,
    age_ms: ageMs,
    physical_verified: false,
    observation: {
      boot_status: obs.boot_status,
      operation_id: obs.operation_id as string | null,
      context,
      receive: {
        state: rx.state,
        phase: rx.phase,
        result: rx.result,
        transaction_id: rx.transaction_id,
        activation_window_ms: actWin,
        ...(download !== undefined ? { download } : {}),
      },
    },
  };
}

export function readOtaOperatorState(raw: unknown, deviceId: string): OtaOperatorState {
  if (
    !isObj(raw) ||
    typeof raw.enabled !== 'boolean' ||
    typeof raw.real_device_writes_enabled !== 'boolean' ||
    raw.automatic_replay !== false
  ) {
    throw new Error('Invalid OTA operator policy');
  }
  const device = parseOtaDeviceObservation(raw.device);
  let latest: OtaOperationSummary | null = null;
  if (raw.latest !== null) {
    if (!isObj(raw.latest) || !isObj(raw.latest.authorization)) {
      throw new Error('Invalid OTA operation');
    }
    const r = raw.latest;
    const gen = asSafeInt(r.generation, 0);
    if (
      r.device_id !== deviceId ||
      typeof r.id !== 'string' ||
      !/^[0-9a-f]{32}$/.test(r.id) ||
      typeof r.task_id !== 'string' ||
      typeof r.release_id !== 'string' ||
      gen === null ||
      r.physical_verified !== false ||
      r.automatic_replay !== false ||
      ![
        'CREATED',
        'PREPARING',
        'READY_TO_ACTIVATE',
        'ACTIVATING',
        'PENDING_REBOOT',
        'CONFIRMED',
        'ROLLED_BACK',
        'FAILED',
        'CANCELLED',
        'UNCERTAIN',
      ].includes(String(r.phase)) ||
      typeof r.transaction_id !== 'string' ||
      typeof r.envelope_sha256 !== 'string' ||
      typeof r.image_sha256 !== 'string' ||
      ![r.transaction_id, r.envelope_sha256, r.image_sha256].every((x) => /^[0-9a-f]{64}$/.test(x))
    ) {
      throw new Error('Invalid OTA operation');
    }
    const parseGrant = (v: unknown) => {
      if (!isObj(v) || typeof v.usable !== 'boolean' || typeof v.status !== 'string') {
        throw new Error('Invalid OTA operation');
      }
      const exp = v.expires_at === null ? null : asEpoch(v.expires_at);
      if (v.expires_at !== null && exp === null) throw new Error('Invalid OTA operation');
      return { status: v.status, usable: v.usable, expires_at: exp };
    };
    latest = {
      id: r.id,
      device_id: deviceId,
      task_id: r.task_id,
      release_id: r.release_id,
      generation: gen,
      phase: String(r.phase),
      transaction_id: r.transaction_id,
      envelope_sha256: r.envelope_sha256,
      image_sha256: r.image_sha256,
      prepare_approval: typeof r.prepare_approval === 'string' ? r.prepare_approval : null,
      activate_approval: typeof r.activate_approval === 'string' ? r.activate_approval : null,
      error: typeof r.error === 'string' ? r.error : null,
      task:
        isObj(r.task) && typeof r.task.status === 'string' ? { status: r.task.status } : null,
      physical_verified: false,
      automatic_replay: false,
      authorization: {
        prepare: parseGrant(r.authorization.prepare),
        activate: parseGrant(r.authorization.activate),
      },
      device: parseOtaDeviceObservation(r.device),
    };
  }
  return {
    enabled: raw.enabled,
    real_device_writes_enabled: raw.real_device_writes_enabled,
    automatic_replay: false,
    latest,
    device,
  };
}

export function readGovernanceMemoryLog(raw: unknown): GovernanceMemoryLog {
  const fail = (): never => {
    throw new Error('Invalid governance memory log');
  };
  if (!isObj(raw)) return fail();
  const retainedCount = asSafeInt(raw.retained_count, 0);
  const evictedCount = asSafeInt(raw.evicted_count, 0);
  const unconfirmedCount = asSafeInt(raw.durable_write_unconfirmed_count, 0);
  const retainedUnconfirmed = asSafeInt(raw.retained_unconfirmed_count, 0);
  if (
    asSafeInt(raw.schema_version, 1, 1) !== 1 ||
    raw.scope !== 'PROCESS_LIFETIME' ||
    raw.history_complete !== false ||
    raw.persistence !== 'bounded_memory' ||
    typeof raw.chain_valid !== 'boolean' ||
    retainedCount === null ||
    evictedCount === null ||
    unconfirmedCount === null ||
    retainedUnconfirmed === null ||
    typeof raw.counter_saturated !== 'boolean' ||
    !Array.isArray(raw.observations)
  ) {
    return fail();
  }
  const observations = raw.observations.map((item) => {
    if (
      !isObj(item) ||
      !isObj(item.event) ||
      !['UNCONFIGURED', 'DURABLE_WRITE_UNCONFIRMED'].includes(String(item.persistence_state))
    ) {
      return fail();
    }
    const e = item.event;
    const seq = asSafeInt(e.seq, 1);
    const occurredAt = asEpoch(e.occurred_at);
    if (
      seq === null ||
      occurredAt === null ||
      typeof e.action !== 'string' ||
      typeof e.outcome !== 'string' ||
      typeof e.actor_role !== 'string' ||
      typeof e.target_id !== 'string' ||
      !isObj(e.details) ||
      typeof e.prev_hash !== 'string' ||
      !/^[0-9a-f]{64}$/.test(e.prev_hash) ||
      typeof e.entry_hash !== 'string' ||
      !/^[0-9a-f]{64}$/.test(e.entry_hash)
    ) {
      return fail();
    }
    return {
      persistence_state: item.persistence_state as
        | 'UNCONFIGURED'
        | 'DURABLE_WRITE_UNCONFIRMED',
      event: {
        seq,
        occurred_at: occurredAt,
        action: e.action,
        outcome: e.outcome,
        actor_role: e.actor_role,
        actor_subject: typeof e.actor_subject === 'string' ? e.actor_subject : null,
        actor_fingerprint:
          typeof e.actor_fingerprint === 'string' ? e.actor_fingerprint : null,
        target_id: e.target_id,
        details: e.details,
        prev_hash: e.prev_hash,
        entry_hash: e.entry_hash,
      },
    };
  });
  return {
    schema_version: 1,
    scope: 'PROCESS_LIFETIME',
    history_complete: false,
    persistence: 'bounded_memory',
    chain_valid: raw.chain_valid,
    retained_count: retainedCount,
    evicted_count: evictedCount,
    durable_write_unconfirmed_count: unconfirmedCount,
    retained_unconfirmed_count: retainedUnconfirmed,
    counter_saturated: raw.counter_saturated,
    observations,
  };
}
