// Client-facing TypeScript contracts extracted from CoCo OS
// (branch integration/coco-full-recovery-20261114 @ 8b981d7befd6c733f4b7b5942cabd4a64d8f92c8).

import type { DisplayObservation } from './displayObservation';
import type { ApprovalStatus } from './ownedApprovals';
import type { AecFrontendReport, DeviceVoiceTurn } from './aecObservation';
import type {
  ModelContextBudget,
  ModelPurposeKey,
  ModelRuntimeLimits,
} from './modelCapabilities';
import type { MicrophonePrivacy } from './voicePrivacyAndBridge';

export type AccessRole = 'console' | 'approver' | 'audit';

export const DEVICE_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

export function isValidDeviceId(value: unknown): value is string {
  return typeof value === 'string' && DEVICE_ID_PATTERN.test(value);
}

export interface ToolCallRecord {
  tool: string;
  args_redacted: Record<string, unknown>;
  category: 'safe' | 'approval' | 'blocked';
  status: 'executed' | 'sent' | 'pending_approval' | 'blocked' | 'failed';
  result_summary?: string | null;
  approval_id?: string | null;
}

export interface AiUsageTotals {
  prompt_tokens: number | null;
  completion_tokens: number | null;
  total_tokens: number | null;
  overflow: boolean;
}

export interface AiTurnUsage extends AiUsageTotals {
  source: 'provider_reported';
  scope: 'turn_responses';
  coverage: 'COMPLETE' | 'PARTIAL' | 'UNAVAILABLE';
  provider_calls: number;
  reported_calls: number;
  profiles: Array<
    AiUsageTotals & {
      profile_id: string | null;
      provider_calls: number;
      reported_calls: number;
    }
  >;
}

export interface ChatResponse {
  conversation_id: string;
  text: string;
  tool_calls: ToolCallRecord[];
  ai_backend: 'openai_compatible' | 'fallback_parser';
  ai_profile_id?: string | null;
  ai_routing_reason?: string | null;
  ai_usage?: AiTurnUsage | null;
  model_calls?: { used: number; limit: number } | null;
  history_status?: 'disabled' | 'saved' | 'not_saved' | 'bypassed';
  task_id?: string | null;
}

export interface SavedConversation {
  conversation_id: string;
  title: string;
  created_at: number;
  updated_at: number;
  pairs: number;
}

export interface ConversationList {
  enabled: boolean;
  conversations: SavedConversation[];
}

export type ChatHistoryContextStatus =
  | 'READY'
  | 'LEGACY_UNKNOWN'
  | 'UNRESOLVED_TURN'
  | 'CONTEXT_TOO_LARGE';

export interface SavedTranscript {
  conversation_id: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  history_format?: 1 | 2;
  context_status?: ChatHistoryContextStatus;
}

export interface DeviceInfo {
  device_id: string;
  online: boolean;
  firmware?: string | null;
  protocol_version?: string | null;
  hardware_inventory?: {
    revision: 1;
    board_profile: string;
    chip_target: string;
    flash_addressable_bytes: number | null;
    flash_detected_bytes: number | null;
    psram_heap_total_bytes: number;
  } | null;
  capabilities: string[];
  state: string;
  display?: DisplayObservation | null;
  boot_mode?: string | null;
  boot_reason?: string | null;
  boot_history_status?: string | null;
  boot_recovery_reason?: string | null;
  boot_count?: number | null;
  unexpected_resets?: number | null;
  unexpected_resets_total?: number | null;
  last_seen?: number | null;
  connection_session?: string | null;
  connection_generation?: number | null;
  control_session_id?: string | null;
  last_heartbeat?: number | null;
  lease_expires_at?: number | null;
  lease_status?: string | null;
  last_disconnect_reason?: string | null;
  last_safety_stop_reason?: string | null;
  pending_motion_count?: number;
  pending_audio_count?: number;
  pending_total_count?: number;
  hardware_verification?: string | null;
  simulation_mode?: boolean | null;
  build_profile?: string | null;
  firmware_commit?: string | null;
  build_dirty?: boolean | null;
  idf_version?: string | null;
  protocol_compatibility?: string | null;
  protocol_compatibility_reason?: string | null;
  dangerous_control_enabled?: boolean;
  dangerous_control_reason?: string | null;
  motion_fault?: 'DEVICE_ERROR' | 'STOP_UNCONFIRMED' | null;
  motion_fault_reason?: string | null;
  motion_fault_since?: number | null;
  motion_recovery_required?: boolean | null;
  motion_recovery_reason?: 'BOOT_CONFIRMATION_REQUIRED' | null;
  control_owner_mode?: string | null;
  control_owner_status?: string | null;
  control_owner_reason?: string | null;
  last_command_id?: string | null;
  last_command_action?: string | null;
  last_command_kind?: string | null;
  last_command_at?: number | null;
  last_result_status?: string | null;
  last_ack_status?: string | null;
  last_result_command_id?: string | null;
  last_result_detail?: string | null;
  last_result_error_category?: string | null;
  last_result_at?: number | null;
  uptime_s?: number | null;
  free_heap?: number | null;
  min_free_heap?: number | null;
  voice_state?: string | null;
  voice_pause_reason?: string | null;
  voice_autostart?: boolean | null;
  voice_muted?: boolean | null;
  voice_mic_owned?: boolean | null;
  voice_utterances_started?: number | null;
  voice_utterances_completed?: number | null;
  voice_utterances_aborted?: number | null;
  voice_interruptions?: number | null;
  voice_last_error?: string | null;
  voice_aec?: string | null;
  voice_vad_tuning?: string | null;
  voice_wake_enabled?: boolean | null;
  voice_wake_state?: string | null;
  voice_wake_model?: string | null;
  voice_wake_phrase?: string | null;
  voice_wake_detections?: number | null;
  voice_wake_error?: string | null;
}

export interface DevicePairingTicket {
  ticket_id: string;
  device_id: string;
  fingerprint: string;
  created_at: number;
  expires_at: number;
}

export interface DevicePairingTicketList {
  tickets: DevicePairingTicket[];
}

export interface CreatedDevicePairingTicket {
  pairing_code: string;
  ticket: DevicePairingTicket;
  replaced: boolean;
}

export interface CanceledDevicePairingTicket {
  canceled: boolean;
  ticket: DevicePairingTicket;
}

export interface DeviceCredential {
  device_id: string;
  status: 'active' | 'revoked';
  version: number;
  fingerprint: string;
  created_at: number;
  updated_at: number;
  revoked_at: number | null;
}

export interface DeviceCredentialList {
  mode: 'per-device';
  credentials: DeviceCredential[];
}

export interface IssuedDeviceCredential {
  token: string;
  credential: DeviceCredential;
  disconnected: boolean;
}

export interface RevokedDeviceCredential {
  credential: DeviceCredential;
  changed: boolean;
  disconnected: boolean;
}

export interface Approval {
  approval_id: string;
  tool: string;
  args_redacted: Record<string, unknown>;
  reason: string;
  status: ApprovalStatus;
  created_at: number;
  result_summary?: string | null;
}

export interface VoiceHealthSummary {
  voice_enabled?: boolean;
  language?: string;
  supported_languages?: string[];
  language_store_healthy?: boolean;
  tts_provider_type?: string;
  asr_provider_type?: string;
  tts_is_fake?: boolean;
  synth_enabled?: boolean;
  scope?: string;
  generation?: number;
  control_plane_mode?: string;
  queue_depth?: number;
  pack_version?: number;
  catalog_message_count?: number;
  audio_files_present?: number;
  audio_files_declared?: number;
}

export interface HealthInfo {
  status: string;
  version: string;
  ai_configured: boolean;
  ai_model: string;
  language?: string;
  supported_languages?: string[];
  scope?: string;
  voice?: VoiceHealthSummary;
}

export type LanguageChangeStatus =
  | 'applied'
  | 'unchanged'
  | 'rejected'
  | 'degraded'
  | 'failed';

export interface LanguageSettings {
  language: string;
  supported_languages: string[];
  default_language?: string;
  scope?: string;
  generation?: number;
  persisted?: boolean;
  status?: LanguageChangeStatus;
  previous_language?: string;
  message?: string;
  error_code?: string;
  tts?: Record<string, string | number>;
  asr?: Record<string, string | number>;
  request_id?: string;
}

export interface VoiceRuntimeStatus {
  language: string;
  generation: number;
  scope: string;
  queue_depth: number;
  speaking: boolean;
  current_message_id?: string | null;
  last_status?: string | null;
  tts_provider_type: string;
  asr_provider_type: string;
  tts: Record<string, string | number>;
  asr: Record<string, string | number>;
  pack_version: number;
  catalog_message_count: number;
  audio_files_present: number;
  audio_files_declared: number;
  persisted: boolean;
  synth_enabled?: boolean;
  tts_is_fake?: boolean;
}

export type MotionAction = 'stop' | 'forward' | 'backward' | 'left' | 'right';

export interface MotionCommandResponse {
  sent: Record<string, unknown>;
}

export type AppSocketStatus =
  | 'no_token'
  | 'mock'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'error';

export type AppSocketOutboundFrame =
  | { type: 'app.auth'; token: string }
  | { type: 'ping' }
  | { type: 'settings.language.get'; request_id?: string }
  | { type: 'settings.language.set'; language: string; request_id?: string };

export interface AppSocketInboundEvent {
  type: string;
  device_id?: string;
  [key: string]: unknown;
}

// ---- Phase-2 Product Capabilities: AI Profiles, Memory, Workflows, Voice, Governance ----

export interface AiProfileSummary {
  id: string;
  label: string;
  model: string;
  configured: boolean;
  active?: boolean;
  breaker_state?: string;
  context_budget?: ModelContextBudget | null;
}

export interface AiProfileCatalog {
  active_profile_id: string | null;
  fallback_order: string[];
  profiles: AiProfileSummary[];
  purpose_profiles?: Partial<Record<ModelPurposeKey, string>>;
  runtime_limits?: ModelRuntimeLimits | null;
}

export type MemoryCategory = 'profile' | 'preference' | 'fact' | 'routine' | 'note';

export interface CompanionMemoryItem {
  memory_id: string;
  key: string;
  category: MemoryCategory | string;
  summary: string;
  pinned: boolean;
  updated_at: number;
}

export interface CompanionMemoryList {
  enabled: boolean;
  voice_mode: 'off' | 'read' | 'read_write';
  categories: string[];
  max_entries: number;
  total_entries: number;
  pinned_entries: number;
  items: CompanionMemoryItem[];
}

export interface CompanionMemoryUpsertRequest {
  key: string;
  category: MemoryCategory | string;
  summary: string;
  pinned?: boolean;
}

export interface WorkflowPlanStep {
  text: string;
  status: 'todo' | 'doing' | 'done';
}

export interface WorkflowTaskSummary {
  task_id: string;
  status: string;
  summary: string | null;
  updated_at: number;
  error_category?: string | null;
}

export interface WorkflowRecentList {
  schema_version: 1;
  scope: string;
  tasks: WorkflowTaskSummary[];
}

export interface WorkflowSnapshot {
  schema_version: 1;
  task: WorkflowTaskSummary & Record<string, unknown>;
  model_calls: { used: number; limit: number; source: 'LIVE' | 'CHECKPOINT' } | null;
  requested_profile_id: string | null;
  response_profile_id: string | null;
  conversation_id: string;
  storage: 'PERSISTED' | 'PROCESS_LOCAL';
  revision: number;
  plan: {
    goal: string;
    steps: WorkflowPlanStep[];
    note?: string;
  } | null;
  completed_steps: number;
  total_steps: number;
  effects_confirmed: boolean;
  automatic_replay: boolean;
  state?: string;
  cancellation_requested?: boolean;
  review_each_step?: boolean;
  tool_activity?: {
    sequence: number;
    tool: string;
    status: 'requested' | 'executed' | 'sent' | 'pending_approval' | 'blocked' | 'failed';
    step_index: number;
    round_index: number;
    source: 'LIVE' | 'CHECKPOINT';
  } | null;
  model_usage?: {
    provider_calls: number;
    reported_calls: number;
    prompt_tokens: number | null;
    completion_tokens: number | null;
    total_tokens: number | null;
    overflow: false;
    coverage: 'COMPLETE' | 'PARTIAL' | 'UNAVAILABLE';
    source: 'LIVE' | 'CHECKPOINT';
    scope: 'WORKFLOW_RESPONSES';
    accounting: 'PROVIDER_REPORTED';
  } | null;
}

export type WorkflowLaunchReceipt =
  | { state: 'RUNNING' | 'RETAINED'; workflow: WorkflowSnapshot }
  | { state: 'STOP_BYPASSED' };

export interface WorkflowLaunchRequest {
  goal: string;
  steps: string[];
  request_id: string;
  remember?: boolean;
  max_model_calls?: number;
  model_profile_id?: string | null;
  device_id?: string | null;
  review_each_step?: boolean;
}

export interface WorkflowContinueRequest extends WorkflowLaunchRequest {
  expected_revision: number;
  skip_unconfirmed_step?: boolean;
}

export interface VoiceDraftTranscription {
  schema_version: 1;
  mode: 'utterance';
  text: string;
  language: 'zh-CN' | 'en-US';
  generation: number;
  received_bytes: number;
  duration_ms: number;
}

export interface VoiceSpeechWavResult {
  audio: Uint8Array;
  byteLength: number;
  durationMs: number;
  sampleRate: number;
  channels: 1 | 2;
  language: string | null;
  generation: number | null;
  validRiffHeader: boolean;
}

export type InteractionPresetId =
  | 'greet'
  | 'acknowledge'
  | 'listening_focus'
  | 'thinking_pose'
  | 'calm_sleep';

export interface DeviceInteractionState {
  schema_version: 1;
  generated_at: number;
  device_id: string;
  mode: 'REAL_DEVICE' | 'SIMULATION' | 'ONLINE_UNATTESTED' | 'OFFLINE';
  online: boolean;
  lease_status: string;
  control_session_id: string | null;
  connection_generation: number | null;
  recommended_preset: InteractionPresetId;
  auto_dispatched: false;
  hardware_verification: string;
  hardware_motion_verified: boolean;
  motion_gate: {
    dangerous_control_enabled: boolean;
    dangerous_control_reason: string;
    motion_fault: string | null;
    motion_recovery_required: boolean | null;
    head_gesture_allowed: boolean;
    head_blocked_reason: string | null;
  };
}

export interface InteractionExecutionResult {
  schema_version: 1;
  device_id: string;
  preset_id: InteractionPresetId;
  mode: string;
  degraded_face_only: boolean;
  head_gesture_status: string;
  head_gesture_skipped_reason: string | null;
  aborted_reason: string | null;
  steps: Array<{
    step: 'face' | 'head' | 'beep';
    command_id: string;
    action: string;
    status: string;
    ok: boolean | null;
    error_code: string | null;
  }>;
  actuates_tracks: false;
  hardware_motion_verified: boolean;
}

export type TimelineSource =
  | 'sentinel_alert'
  | 'device_event'
  | 'device_pki'
  | 'ota_governance'
  | 'live_registry';

export interface UnifiedTimelineItem {
  notification_id: string;
  source: TimelineSource;
  device_id: string | null;
  occurred_at: number;
  clock_source: string;
  severity: 'critical' | 'warning' | 'info';
  status: string;
  title: string;
  summary: string;
  ephemeral: boolean;
  acknowledged: boolean;
  acknowledged_at: number | null;
  acknowledged_note: string | null;
}

export interface UnifiedTimelineResponse {
  schema_version: 1;
  generated_at: number;
  device_id: string | null;
  ack_persistence: 'sqlite' | 'bounded_memory';
  acknowledgment_grants_authority: false;
  source_states: Record<TimelineSource, string>;
  unacknowledged_count: number;
  items: UnifiedTimelineItem[];
}

export interface DeviceOtaReadinessSummary {
  schema_version: 1;
  device_id: string;
  device_source: 'REAL_DEVICE' | 'SIMULATION' | 'OFFLINE' | 'UNKNOWN';
  channel: 'stable' | 'candidate' | 'maintenance';
  verdict: string;
  blockers: string[];
  version_status: string;
  observed_firmware: string | null;
  device_update_authorized: false;
  auto_flash_enabled: false;
  hardware_ab_verified: false;
}

export interface DevicePkiCertificateSummary {
  serial_hex: string;
  device_id: string;
  fingerprint_sha256: string;
  status: 'active' | 'expired' | 'revoked';
  issued_at: number;
  not_after: number;
  expiring_soon: boolean;
  seconds_until_expiry: number;
  revoked_at: number | null;
  revocation_reason: string | null;
}

export interface DevicePkiCertificateList {
  schema_version: 1;
  configured: boolean;
  total?: number;
  certificates: DevicePkiCertificateSummary[];
}

export interface OperatorIdentityInfo {
  schema_version: 1;
  role: AccessRole;
  mode: 'subject' | 'legacy_credential';
  subject_id: string | null;
  owner_key: string;
  credential_fingerprint: string;
  credential_expires_at: number | null;
  voice_memory_scope: 'unassigned' | 'this_subject' | 'another_subject';
  control_scope: string;
}

export interface WorkflowRuntimeStatus {
  schema_version: 1;
  scope: string;
  policy: {
    max_active: number;
    timeout_s: number;
    max_model_calls: number;
  };
  active: number;
  admitting: number;
  available: number;
}

export interface WorkflowQueryRequest {
  query?: string;
  status?: string;
  limit?: number;
  cursor?: string | null;
}

export interface WorkflowQueryItem {
  task_id: string;
  kind: 'workflow';
  status: string;
  summary: string | null;
  updated_at: number;
  followup_available: boolean;
}

export interface WorkflowQueryPage {
  tasks: WorkflowQueryItem[];
  has_more: boolean;
  next_cursor: string | null;
  total_matched: number;
  retained_count: number;
}

export interface VoiceDraftSessionInfo {
  schema_version: 1;
  session_id: string;
  state: 'OPEN';
  language: 'zh-CN' | 'en-US';
  generation: number;
  max_bytes: number;
  idle_ttl_s: number;
  draft_only: true;
}

export interface VoicePartialDraftChunk {
  schema_version: 1;
  session_id: string;
  mode: 'partial';
  state: 'OPEN';
  partial_text: string;
  partial_status: 'BUFFERING' | 'UPDATED' | 'SILENCE' | 'DEFERRED_BUSY';
  language: 'zh-CN' | 'en-US';
  generation: number;
  chunk_count: number;
  received_bytes: number;
  duration_ms: number;
  draft_only: true;
}

export interface SentinelRuleNotice {
  device_id: string;
  event_id: string;
  rule_id: string;
  summary: string;
  severity: string;
  status: 'ACTIVE' | 'RESOLVED';
  first_seen_at: number;
  last_seen_at: number;
  resolved_at: number | null;
  occurrence_count: number;
}

export interface SentinelNoticeFeed {
  schema_version: 1;
  state: 'READY' | 'NO_STORAGE';
  generated_at: number;
  retained_only: boolean;
  events: SentinelRuleNotice[];
}

export interface ServerNoticeReceipts {
  schema_version: 1;
  owner: string;
  persistence: 'sqlite' | 'bounded_memory';
  keys: string[];
  acknowledgment_grants_authority: false;
}

// ---- Security Posture & Hash-Chained Governance Audit Contracts ----

export interface SecurityPostureSummary {
  schema_version: 1;
  generated_at: number;
  overall_posture: 'HARDENED' | 'BASELINE' | 'DEGRADED';
  operator_auth: {
    mode: 'managed_identities' | 'role_tokens';
    all_roles_configured: boolean;
    invalid_roles: string[];
  };
  device_trust: {
    credential_mode: 'per_device' | 'shared_token' | 'unavailable';
    mtls_required: boolean;
    pki_enrolled_required: boolean;
    pki_ready: boolean;
  };
  ota_governance: {
    catalog_configured: boolean;
    trusted_signing_keys_configured: boolean;
    auto_flash_enabled: false;
  };
  runtime_protections: {
    single_process_control_owner_safe: boolean;
    file_sandbox_enforced: boolean;
    ssrf_guard_enforced: boolean;
    http_security_headers_enabled: boolean;
    governance_mutation_rate_limit_per_min: number;
    receipt_mutation_rate_limit_per_min: number;
  };
  audit_and_persistence: {
    audit_mode: 'sqlite' | 'bounded_memory' | 'unavailable';
    governance_chain_mode: 'sqlite' | 'bounded_memory';
    governance_chain_valid: boolean;
    approval_persistence: 'sqlite' | 'bounded_memory';
    task_journal_persistence: 'sqlite' | 'bounded_memory';
    timeline_ack_persistence: 'sqlite' | 'bounded_memory';
  };
  warnings: string[];
}

export interface GovernanceAuditEvent {
  seq: number;
  occurred_at: number;
  action: string;
  outcome: string;
  actor_role: string;
  actor_subject: string | null;
  actor_fingerprint: string | null;
  target_id: string;
  details: Record<string, unknown>;
  prev_hash: string;
  entry_hash: string;
}

export interface SecurityGovernanceLog {
  schema_version: 1;
  persistence: 'sqlite' | 'bounded_memory';
  chain_valid: boolean;
  retained_count: number;
  events: GovernanceAuditEvent[];
}

export type AuditStreamRecord = Record<string, unknown>;

export interface StoreCoverageItem {
  store_id: string;
  kind: 'sqlite' | 'private_file';
  configured: boolean;
  present_on_disk: boolean;
  covered_by_ops_backup: boolean;
  ops_label: string | null;
}

export interface StoreCoverageSummary {
  schema_version: 1;
  generated_at: number;
  ops_configured: boolean;
  verdict: 'COMPLETE' | 'PARTIAL' | 'OPS_UNCONFIGURED' | 'OPS_UNREADABLE';
  last_snapshot: string | null;
  last_completed_at: number | null;
  configured_count: number;
  covered_count: number;
  uncovered_stores: string[];
  stores: StoreCoverageItem[];
}

export interface DeviceVoiceHealth {
  device_id: string;
  online: boolean;
  voice: {
    state?: string | null;
    pause_reason?: string | null;
    autostart?: boolean | null;
    muted?: boolean | null;
    mic_owned?: boolean | null;
    utterances_started?: number | null;
    utterances_completed?: number | null;
    utterances_aborted?: number | null;
    interruptions?: number | null;
    last_error?: string | null;
    aec?: string | null;
    aec_frontend: AecFrontendReport;
    vad_tuning?: string | null;
    duplex_mode?: string | null;
  };
  active_turn?: DeviceVoiceTurn | null;
  last_turn?: DeviceVoiceTurn | null;
  microphone_privacy?: MicrophonePrivacy | null;
  conversation?: {
    conversation_id?: string | null;
    turns?: DeviceVoiceTurn[];
    shared_chat?: {
      conversation_id: string;
      pairs: number;
      status: 'READY' | 'RECONFIRM_REQUIRED';
    } | null;
  } | null;
}

export interface OperationsReadinessReport {
  schema_version: 1;
  generated_at: number;
  overall_readiness: 'READY' | 'ATTENTION_REQUIRED' | 'DEGRADED';
  attention_codes: string[];
  boundaries: {
    secrets_included: false;
    paths_included: false;
    hardware_safety_confirmed: false;
    acoustic_full_duplex_verified: false;
  };
  ai_and_voice: {
    ai_configured: boolean;
    ai_model_configured: boolean;
    asr_provider: string;
    tts_provider: string;
    mobile_aac_decoder_ready?: boolean;
  };
  security_summary: {
    overall_posture: 'HARDENED' | 'BASELINE' | 'DEGRADED';
    operator_auth_mode: 'managed_identities' | 'role_tokens';
    all_roles_configured: boolean;
    credential_mode: 'per_device' | 'shared_token' | 'unavailable';
    mtls_required: boolean;
    pki_ready: boolean;
    governance_chain_valid: boolean;
    single_process_control_owner_safe: boolean;
  };
  backup_summary: {
    ops_configured: boolean;
    verdict: 'COMPLETE' | 'PARTIAL' | 'OPS_UNCONFIGURED' | 'OPS_UNREADABLE';
    configured_count: number;
    covered_count: number;
    uncovered_stores: string[];
    last_snapshot: string | null;
    last_completed_at: number | null;
  };
  workflow_summary: {
    max_active: number;
    timeout_s: number;
    max_model_calls: number;
    active: number;
    admitting: number;
    available: number;
  };
  fleet_and_aec: {
    registered_devices: number;
    online_devices: number;
    status_current_online?: number;
    status_not_current_online?: number;
    motion_locked_devices: number;
    aec_reported_online: number;
    aec_stale_online: number;
    aec_unknown_online: number;
    aec_filtered_software_online: number;
    aec_scope: 'SOFTWARE_SAMPLE';
  };
  mobile_push_summary?: {
    active_subscriptions: number;
    max_total: number;
    relay_configured: boolean;
    grants_approval_or_control_authority: false;
  };
  hil_summary: {
    records: number;
    durable: boolean;
    all_hardware_verified: boolean;
    not_passed_count: number;
  };
  microphone_privacy_summary?: {
    scope: 'DEVICE_REPORTED_SOFTWARE_GATE';
    includes_simulation: true;
    physical_power_verified: false;
    capture_permitted_online: number;
    muted_online: number;
    pending_online: number;
    unavailable_online: number;
    unknown_online: number;
  };
}
