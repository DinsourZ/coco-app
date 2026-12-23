import {
  isValidDeviceId,
  readControlContext,
  validVoiceConversationId,
  type AiProfileCatalog,
  type Approval,
  type AuditStreamRecord,
  type CanceledDevicePairingTicket,
  type ChatCancellation,
  type ChatResponse,
  type CompanionMemoryItem,
  type CompanionMemoryList,
  type CompanionMemoryUpsertRequest,
  type ControlContext,
  type ConversationList,
  type CreatedDevicePairingTicket,
  type DeviceCredential,
  type DeviceCredentialList,
  type DeviceInfo,
  type DeviceInteractionState,
  type DeviceOtaReadinessSummary,
  type DevicePairingTicket,
  type DevicePairingTicketList,
  type DevicePkiCertificateList,
  type DeviceVoiceHealth,
  type GovernanceMemoryLog,
  type HealthInfo,
  type InteractionExecutionResult,
  type InteractionPresetId,
  type IssuedDeviceCredential,
  type LanguageSettings,
  type MicrophoneControlReceipt,
  type MicrophonePrivacy,
  type MotionAction,
  type MotionCommandResponse,
  type MobileVoiceAvailability,
  type OperationsReadinessReport,
  type OperatorIdentityInfo,
  type OtaOperatorState,
  type OwnedApproval,
  type OwnedApprovals,
  type OwnedTaskHistory,
  type RevokedDeviceCredential,
  type SavedTranscript,
  type SecurityGovernanceLog,
  type SecurityPostureSummary,
  type SentinelNoticeFeed,
  type ServerNoticeReceipts,
  type StoreCoverageSummary,
  type TaskTrace,
  type TimelineSource,
  type UnifiedTimelineItem,
  type UnifiedTimelineResponse,
  type VoiceConversationHandoff,
  type VoiceDraftSessionInfo,
  type VoiceDraftTranscription,
  type VoicePartialDraftChunk,
  type VoiceRuntimeStatus,
  type VoiceSpeechWavResult,
  type VoiceTaskSnapshot,
  type WorkflowContinueRequest,
  type WorkflowFinalResult,
  type WorkflowLaunchRequest,
  type WorkflowLaunchReceipt,
  type WorkflowQueryPage,
  type WorkflowQueryRequest,
  type WorkflowRecentList,
  type WorkflowRuntimeStatus,
  type WorkflowSnapshot,
  type MobilePushCategory,
  type MobilePushDigest,
  type MobilePushRegistration,
  type MobilePushRegistrationInput,
  type MobilePushRegistrationReceipt,
  type MobilePushStatus,
  type DeviceSpeakerStatus,
  type DeviceOnboardingSnapshot,
  type InteractionEvent,
  type PersonalityPreferences,
  type PersonalitySnapshot,
  type TaskInteraction,
  validatePersonalityPreferences,
  validateReplyWav,
} from '@coco/protocol';
import { ApiError } from './errors';
import type { ChatRequestOptions, CoCoClient } from './interfaces';

/**
 * Fully synthetic, offline Mock client for UI development without a physical
 * robot or private backend. Contains zero real device IDs, endpoints, or keys.
 */
export class MockCoCoClient implements CoCoClient {
  readonly mode = 'mock' as const;

  private language = 'zh-CN';
  private languageGen = 1;
  private ticketCounter = 1;
  private conversationCounter = 1;

  private deviceList: DeviceInfo[];
  private tickets: DevicePairingTicket[];
  private credentials: DeviceCredential[];
  private transcripts: Map<string, { title: string; created_at: number; updated_at: number; messages: Array<{ role: 'user' | 'assistant'; content: string }> }>;
  private approvalList: Approval[];
  private activeProfileId = 'default-local';
  private memoryItems: CompanionMemoryItem[];
  private personaState: {
    saved: boolean;
    preferences: PersonalityPreferences;
    memory_id: string | null;
    expires_at: number | null;
  } = {
    saved: false,
    preferences: {
      name: 'CoCo',
      description: '友好、自然，依据真实状态回答。',
      style: 'friendly',
      language: 'auto',
      voice_profile: null,
      expression: 'restrained',
      verbosity: 'brief',
    },
    memory_id: null,
    expires_at: null,
  };
  private workflows: Map<string, WorkflowSnapshot>;
  private workflowRequests = new Map<string, { taskId: string; intent: string }>();
  private workflowSeq = 1;
  private ackedTimelineIds = new Set<string>();
  private syncedNoticeReceiptKeys: string[] = [];
  private pushRegistrations: MobilePushRegistration[] = [];
  private pushSeq = 1;
  private speakerLevels = new Map<string, number>([['mock-coco-01', 60]]);
  private micMutedByDevice = new Map<string, { muted: boolean; requestId: string; acceptedAt: number }>([
    ['mock-coco-01', { muted: true, requestId: '1'.repeat(32), acceptedAt: Math.floor(Date.now() / 1000) - 30 }],
  ]);
  private voiceConvByDevice = new Map<
    string,
    { id: string; sharedChat?: { conversation_id: string; pairs: number; status: 'READY' | 'RECONFIRM_REQUIRED' } }
  >([['mock-coco-01', { id: 'conv-0000000000000001' }]]);
  private cancelledVoiceTasks = new Set<string>();
  private handoffSeq = 2;
  private draftSessions = new Map<string, { bytes: number; chunks: number; lang: 'zh-CN' | 'en-US'; gen: number }>();
  private governanceEvents: SecurityGovernanceLog['events'] = [
    {
      seq: 1,
      occurred_at: Math.floor(Date.now() / 1000) - 900,
      action: 'device_pki.issue',
      outcome: 'succeeded',
      actor_role: 'console',
      actor_subject: 'sub_mockops1',
      actor_fingerprint: 'sha256:0000mockconsole1',
      target_id: 'mock-coco-01',
      details: { serial_hex: '01ab0000mock0001', csr_pem: '[REDACTED]' },
      prev_hash: '0'.repeat(64),
      entry_hash: 'a'.repeat(64),
    },
  ];

  constructor() {
    const now = Math.floor(Date.now() / 1000);
    this.deviceList = [
      {
        device_id: 'mock-coco-01',
        online: true,
        firmware: '0.1.0-mock',
        protocol_version: '1',
        build_profile: 'default',
        firmware_commit: 'mock-host-0001',
        build_dirty: false,
        idf_version: 'mock-idf-v1',
        hardware_inventory: {
          revision: 1,
          board_profile: 'coco_s3_mock',
          chip_target: 'esp32s3',
          flash_addressable_bytes: 8_388_608,
          flash_detected_bytes: 16_777_216,
          psram_heap_total_bytes: 8_388_608,
        },
        capabilities: ['motion', 'face', 'beep', 'voice', 'speaker_volume_v1'],
        state: 'idle',
        display: {
          selected: 'normal',
          visible: 'normal',
          selected_revision: 3,
          visible_revision: 3,
          visible_valid: true,
          available: true,
          hil_active: false,
          inputs_stale: false,
          coalesced_requests: 0,
          draw_budget_exhaustions: 0,
          draw_failures: 0,
        },
        boot_mode: 'NORMAL',
        boot_reason: 'POWER_ON',
        last_seen: now - 2,
        connection_generation: 4,
        control_session_id: '0123456789abcdef0123456789abcdef',
        lease_status: 'active',
        simulation_mode: true,
        hardware_verification: 'SOFTWARE_ONLY',
        dangerous_control_enabled: false,
        dangerous_control_reason: 'MOCK_SIMULATION_MODE',
        motion_fault: null,
        motion_recovery_required: false,
        motion_recovery_reason: null,
        uptime_s: 412,
        voice_state: 'idle',
        voice_wake_enabled: false,
      },
      {
        device_id: 'mock-coco-02',
        online: false,
        firmware: '0.1.0-mock',
        protocol_version: '1',
        capabilities: ['motion', 'face', 'beep'],
        state: 'offline',
        display: null,
        last_seen: now - 3600,
        lease_status: 'expired',
        last_disconnect_reason: 'LEASE_EXPIRED',
        simulation_mode: true,
        hardware_verification: 'UNVERIFIED',
        dangerous_control_enabled: false,
        dangerous_control_reason: 'DEVICE_OFFLINE',
      },
    ];

    this.tickets = [
      {
        ticket_id: 'mock-ticket-001',
        device_id: 'mock-coco-03',
        fingerprint: 'sha256:0000mockticket01',
        created_at: now - 30,
        expires_at: now + 570,
      },
    ];

    this.credentials = [
      {
        device_id: 'mock-coco-01',
        status: 'active',
        version: 2,
        fingerprint: 'sha256:0000mockdevice01',
        created_at: now - 86400,
        updated_at: now - 1800,
        revoked_at: null,
      },
      {
        device_id: 'mock-coco-02',
        status: 'revoked',
        version: 1,
        fingerprint: 'sha256:0000mockdevice02',
        created_at: now - 172800,
        updated_at: now - 7200,
        revoked_at: now - 7200,
      },
    ];

    this.transcripts = new Map([
      [
        'mock-conv-001',
        {
          title: 'Mock startup check',
          created_at: now - 600,
          updated_at: now - 540,
          messages: [
            { role: 'user', content: 'Check device status' },
            {
              role: 'assistant',
              content:
                '[Mock Mode] mock-coco-01 is online (simulation_mode=true). No physical robot is connected.',
            },
          ],
        },
      ],
    ]);

    this.approvalList = [
      {
        approval_id: 'mock-appr-001',
        tool: 'device.motion.forward',
        args_redacted: { device_id: 'mock-coco-01', duration_ms: 400, speed: 0.2 },
        reason: 'Synthetic approval example for UI preview',
        status: 'pending',
        created_at: now - 120,
        result_summary: null,
      },
    ];

    this.memoryItems = [
      {
        memory_id: 'mem-mock-000001',
        key: 'greeting_style',
        category: 'preference',
        summary: 'Prefers concise bilingual status updates.',
        pinned: true,
        updated_at: now - 300,
      },
    ];

    const seedTaskId = 'wf-mock-001';
    const doneTaskId = 'wf-mock-002';
    this.workflows = new Map([
      [
        seedTaskId,
        {
          schema_version: 1,
          task: {
            task_id: seedTaskId,
            status: 'uncertain',
            summary: 'workflow stopped; inspect tool outcomes before continuing',
            updated_at: now - 60,
            error_category: 'WORKFLOW_APPROVAL_REQUIRED',
          },
          model_calls: { used: 1, limit: 8, source: 'CHECKPOINT' },
          requested_profile_id: 'default-local',
          response_profile_id: 'default-local',
          conversation_id: `workflow.${seedTaskId}`,
          storage: 'PROCESS_LOCAL',
          revision: 2,
          plan: {
            goal: 'Morning status check and greeting',
            steps: [
              { text: 'Summarize device telemetry', status: 'done' },
              { text: 'Display happy greeting expression', status: 'todo' },
            ],
          },
          completed_steps: 1,
          total_steps: 2,
          effects_confirmed: false,
          automatic_replay: false,
        },
      ],
      [
        doneTaskId,
        {
          schema_version: 1,
          task: {
            task_id: doneTaskId,
            status: 'succeeded',
            summary: '[Mock] Fleet readiness and AEC software posture summarized.',
            updated_at: now - 30,
          },
          model_calls: { used: 2, limit: 8, source: 'CHECKPOINT' },
          requested_profile_id: 'default-local',
          response_profile_id: 'default-local',
          conversation_id: `workflow.${doneTaskId}`,
          storage: 'PERSISTED',
          revision: 3,
          plan: {
            goal: 'Generate daily fleet & AEC readiness digest',
            steps: [
              { text: 'Read online device diagnostics', status: 'done' },
              { text: 'Compile redacted operator summary', status: 'done' },
            ],
          },
          completed_steps: 2,
          total_steps: 2,
          effects_confirmed: true,
          automatic_replay: false,
          state: 'SUCCEEDED',
        },
      ],
    ]);
  }

  async health(): Promise<HealthInfo> {
    return {
      status: 'ok (mock)',
      version: '0.1.0-mock',
      ai_configured: false,
      ai_model: 'mock-synthetic-adapter',
      language: this.language,
      supported_languages: ['zh-CN', 'en-US'],
      scope: 'global',
      voice: {
        voice_enabled: false,
        language: this.language,
        supported_languages: ['zh-CN', 'en-US'],
        tts_provider_type: 'fake',
        asr_provider_type: 'unconfigured',
        synth_enabled: false,
      },
    };
  }

  async chat(
    text: string,
    deviceId?: string,
    conversationId?: string,
    _options?: ChatRequestOptions,
  ): Promise<ChatResponse> {
    const trimmed = text.trim();
    const now = Math.floor(Date.now() / 1000);
    const convId = conversationId || `mock-conv-${String(++this.conversationCounter).padStart(3, '0')}`;
    const target = deviceId || 'mock-coco-01';
    const device = this.deviceList.find((item) => item.device_id === target);

    if (device && !device.online && /move|forward|beep|face/i.test(trimmed)) {
      throw new ApiError(404, 'Target device is offline', 'CHAT_DEVICE_OFFLINE');
    }

    const lower = trimmed.toLowerCase();
    let reply = `[Mock Mode] Received "${trimmed}" for ${target}. Connect a live CoCo OS HTTPS backend in Settings for real AI & robot responses.`;
    const toolCalls: ChatResponse['tool_calls'] = [];

    if (lower.includes('stop') || trimmed.includes('停')) {
      if (device && device.online) {
        device.state = 'idle';
        device.last_command_action = 'motion.stop';
        device.last_result_status = 'ok';
        device.last_result_at = now;
      }
      reply = `[Mock Mode] Issued synthetic motion.stop to ${target}. Note: mock mode never controls real hardware.`;
      toolCalls.push({
        tool: 'device.motion.stop',
        args_redacted: { device_id: target },
        category: 'safe',
        status: 'sent',
        result_summary: 'Synthetic STOP acknowledged',
      });
    } else if (lower.includes('beep') || trimmed.includes('嘀')) {
      reply = `[Mock Mode] Queued synthetic beep for ${target}.`;
      toolCalls.push({
        tool: 'device.beep',
        args_redacted: { device_id: target },
        category: 'safe',
        status: 'executed',
        result_summary: 'Synthetic beep ok',
      });
    } else if (lower.includes('forward') || trimmed.includes('前进')) {
      reply = `[Mock Mode] Motion requires explicit approval in safety policy. Created synthetic pending approval.`;
      toolCalls.push({
        tool: 'device.motion.forward',
        args_redacted: { device_id: target, duration_ms: 400, speed: 0.2 },
        category: 'approval',
        status: 'pending_approval',
        approval_id: 'mock-appr-001',
        result_summary: 'Awaiting approver decision (synthetic)',
      });
    }

    const existing = this.transcripts.get(convId);
    if (existing) {
      existing.updated_at = now;
      existing.messages.push({ role: 'user', content: trimmed }, { role: 'assistant', content: reply });
    } else {
      this.transcripts.set(convId, {
        title: trimmed.slice(0, 48) || 'Mock conversation',
        created_at: now,
        updated_at: now,
        messages: [
          { role: 'user', content: trimmed },
          { role: 'assistant', content: reply },
        ],
      });
    }

    const resolvedProfile =
      _options?.modelProfileId ??
      (_options?.modelPurpose === 'DEEP_REASONING' ? 'reasoning-pro' : this.activeProfileId);
    const routingReason = _options?.modelProfileId
      ? 'EXPLICIT_PROFILE'
      : _options?.modelPurpose
        ? 'PURPOSE_PROFILE'
        : 'DEFAULT_PROFILE';

    return {
      conversation_id: convId,
      text: reply,
      tool_calls: toolCalls,
      ai_backend: 'fallback_parser',
      ai_profile_id: resolvedProfile,
      ai_routing_reason: routingReason,
      model_calls: {
        used: 1,
        limit: Math.max(1, Math.min(5, _options?.maxModelCalls ?? 5)),
      },
      history_status: 'saved',
      task_id: `mock-task-${now}`,
    };
  }

  async streamChat(
    text: string,
    deviceId: string | undefined,
    conversationId: string | undefined,
    onEvent: (event: InteractionEvent) => void,
    options: ChatRequestOptions = {},
  ): Promise<ChatResponse> {
    const reqId = options.requestId ?? 'a'.repeat(32);
    const res = await this.chat(text, deviceId, conversationId, options);
    const now = Date.now() / 1000;
    const taskId = res.task_id ?? null;
    const emit = (seq: number, round: number, type: string, payload: Record<string, unknown>) => {
      onEvent({
        schema_version: 1,
        type,
        request_id: reqId,
        conversation_id: res.conversation_id,
        task_id: taskId,
        sequence: seq,
        timestamp: now,
        round,
        payload,
      });
    };
    emit(1, 0, 'interaction.started', { mode: 'NEGOTIATING', physical_execution: 'NOT_ESTABLISHED' });
    emit(2, 1, 'response.started', { mode: 'NATIVE', profile_id: res.ai_profile_id ?? 'default-local' });
    const midpoint = Math.max(1, Math.floor(res.text.length / 2));
    emit(3, 1, 'response.delta', { text: res.text.slice(0, midpoint) });
    if (midpoint < res.text.length) {
      emit(4, 1, 'response.delta', { text: res.text.slice(midpoint) });
      emit(5, 1, 'response.completed', { response: res });
    } else {
      emit(4, 1, 'response.completed', { response: res });
    }
    return res;
  }

  async cancelChatRequest(requestId: string): Promise<ChatCancellation> {
    return {
      schema_version: 1,
      scope: 'process',
      request_id: requestId,
      task_id: null,
      state: 'CANCEL_REQUESTED',
    };
  }

  async chatConversations(): Promise<ConversationList> {
    return {
      enabled: true,
      conversations: Array.from(this.transcripts.entries()).map(([conversation_id, item]) => ({
        conversation_id,
        title: item.title,
        created_at: item.created_at,
        updated_at: item.updated_at,
        pairs: Math.floor(item.messages.length / 2),
      })),
    };
  }

  async chatConversation(id: string): Promise<SavedTranscript> {
    const item = this.transcripts.get(id);
    if (!item) throw new ApiError(404, 'Conversation not found');
    return {
      conversation_id: id,
      messages: [...item.messages],
      history_format: 2,
      context_status: 'READY',
    };
  }

  async deleteChatConversation(id: string): Promise<{ deleted: true }> {
    this.transcripts.delete(id);
    return { deleted: true };
  }

  async devices(): Promise<DeviceInfo[]> {
    const now = Math.floor(Date.now() / 1000);
    return this.deviceList.map((d) => ({
      ...d,
      last_seen: d.online ? now - 1 : d.last_seen,
    }));
  }

  async emergencyStop(deviceId: string): Promise<MotionCommandResponse> {
    const target = this.deviceList.find((item) => item.device_id === deviceId);
    if (!target || !target.online) {
      throw new ApiError(404, `device ${deviceId} is offline`);
    }
    const now = Math.floor(Date.now() / 1000);
    target.state = 'idle';
    target.motion_fault = null;
    target.motion_recovery_required = false;
    target.motion_recovery_reason = null;
    target.last_command_action = 'motion.stop';
    target.last_result_status = 'ok';
    target.last_result_at = now;
    return {
      sent: {
        type: 'device.command',
        id: `mock-stop-${now}`,
        action: 'motion.stop',
        args: {},
      },
    };
  }

  async motion(
    deviceId: string,
    action: MotionAction,
    context?: ControlContext,
  ): Promise<MotionCommandResponse> {
    if (action === 'stop') {
      return this.emergencyStop(deviceId);
    }
    const target = this.deviceList.find((item) => item.device_id === deviceId);
    if (!target || !target.online) {
      throw new ApiError(404, `device ${deviceId} is offline`);
    }
    if (
      context &&
      (context.control_session_id !== target.control_session_id ||
        context.connection_generation !== target.connection_generation)
    ) {
      throw new ApiError(409, 'Control context stale', 'CONTROL_CONTEXT_STALE');
    }
    const now = Math.floor(Date.now() / 1000);
    target.last_command_action = `motion.${action}`;
    target.last_result_status = 'ok';
    target.last_result_at = now;
    return {
      sent: {
        type: 'device.command',
        id: `mock-motion-${now}`,
        action: `motion.${action}`,
        args: { duration_ms: 400, speed: 0.2 },
      },
    };
  }

  async face(
    deviceId: string,
    expression: 'normal' | 'happy' | 'sleep' | 'error',
  ): Promise<Record<string, unknown>> {
    const target = this.deviceList.find((item) => item.device_id === deviceId);
    if (!target || !target.online) {
      throw new ApiError(404, `device ${deviceId} is offline`);
    }
    if (target.display) {
      const nextRev = target.display.selected_revision + 1;
      target.display = {
        ...target.display,
        selected: expression,
        visible: expression,
        selected_revision: nextRev,
        visible_revision: nextRev,
      };
    }
    return { sent: { action: `face.${expression}` } };
  }

  async beep(deviceId: string): Promise<Record<string, unknown>> {
    const target = this.deviceList.find((item) => item.device_id === deviceId);
    if (!target || !target.online) {
      throw new ApiError(404, `device ${deviceId} is offline`);
    }
    return { sent: { action: 'beep' } };
  }

  async deviceSpeakerStatus(deviceId: string): Promise<DeviceSpeakerStatus> {
    const target = this.deviceList.find((item) => item.device_id === deviceId);
    if (!target) {
      throw new ApiError(404, `unknown device ${deviceId}`);
    }
    const supported = target.capabilities.includes('speaker_volume_v1');
    const current = target.online && supported;
    return {
      device_id: deviceId,
      supported,
      level: current ? (this.speakerLevels.get(deviceId) ?? 60) : null,
      freshness: target.online ? 'CURRENT' : 'UNKNOWN',
      report_age_s: target.online ? 0.5 : null,
    };
  }

  async setDeviceSpeakerVolume(
    deviceId: string,
    level: number,
  ): Promise<Record<string, unknown>> {
    if (!Number.isInteger(level) || level < 0 || level > 100) {
      throw new Error('Speaker volume level must be an integer 0..100');
    }
    const target = this.deviceList.find((item) => item.device_id === deviceId);
    if (!target || !target.online) {
      throw new ApiError(404, `device ${deviceId} is offline`);
    }
    if (!target.capabilities.includes('speaker_volume_v1')) {
      throw new ApiError(
        409,
        'This device has not declared speaker volume control.',
        'SPEAKER_VOLUME_UNAVAILABLE',
      );
    }
    this.speakerLevels.set(deviceId, level);
    return { sent: { action: 'audio.volume', args: { level } } };
  }

  async deviceOnboarding(deviceId: string): Promise<DeviceOnboardingSnapshot> {
    if (!isValidDeviceId(deviceId)) {
      throw new ApiError(400, 'Invalid device ID');
    }
    const target = this.deviceList.find((item) => item.device_id === deviceId);
    if (!target) {
      throw new ApiError(
        404,
        'No retained authenticated device connection; use the existing pairing flow.',
        'DEVICE_NOT_REGISTERED',
      );
    }
    const now = Math.floor(Date.now() / 1000);
    const online = target.online;
    const caps = Array.from(new Set(target.capabilities)).sort();
    const motion: string[] = caps.filter((c) => c === 'motion' || c === 'hil_actuation_v1');
    const audio: string[] = caps.filter((c) =>
      [
        'beep',
        'audio',
        'audio_pcm16_inline',
        'audio_pcm16_stream',
        'audio_pcm16_live_stream',
        'audio_pcm16_live_stream_v2',
        'audio_capture_pcm16',
        'speaker_volume_v1',
      ].includes(c),
    );
    const display: string[] = caps.filter((c) => c === 'face');
    const optional = caps.filter(
      (c) => !motion.includes(c) && !audio.includes(c) && !display.includes(c),
    );
    const inv = target.hardware_inventory ?? null;
    return {
      schema_version: 1,
      device_id: deviceId,
      snapshot_at: now,
      source: online ? 'SIMULATION' : 'STALE',
      source_basis: 'DEVICE_DECLARATION',
      software_state: !online
        ? 'OFFLINE'
        : inv && caps.length > 0
          ? 'DISCOVERED'
          : 'DISCOVERY_INCOMPLETE',
      connection: {
        online,
        generation: online ? (target.connection_generation ?? 1) : null,
        control_session_id: online ? (target.control_session_id ?? null) : null,
        lease_status: online ? (target.lease_status ?? 'active') : 'offline',
        protocol_compatibility: 'COMPATIBLE',
      },
      discovery: {
        firmware: target.firmware ?? null,
        protocol_version: target.protocol_version ?? '1',
        build_profile: target.build_profile ?? 'default',
        firmware_commit: target.firmware_commit ?? 'mock-host-0001',
        build_dirty: target.build_dirty ?? false,
        idf_version: target.idf_version ?? 'mock-idf-v1',
        inventory: inv,
        capabilities: { motion, audio, display, optional },
        freshness: online ? 'CURRENT_CONNECTION' : 'STALE',
      },
      status: {
        freshness: online ? 'CURRENT' : 'UNKNOWN',
        received_at: online ? now : null,
        age_s: online ? 0.5 : null,
        max_age_s: 15,
      },
      steps: [
        {
          id: 'connection',
          state: online ? 'SATISFIED' : 'WAITING',
          reason: online ? 'AUTHENTICATED_CONNECTION' : 'DEVICE_OFFLINE',
        },
        {
          id: 'protocol',
          state: online ? 'SATISFIED' : 'WAITING',
          reason: online ? 'COMPATIBLE' : 'DEVICE_OFFLINE',
        },
        {
          id: 'capabilities',
          state: online ? (caps.length > 0 ? 'SATISFIED' : 'UNSUPPORTED') : 'WAITING',
          reason: online ? 'DECLARED_SOFTWARE_INTERFACES' : 'DEVICE_OFFLINE',
        },
        {
          id: 'inventory',
          state: online ? (inv ? 'SATISFIED' : 'UNSUPPORTED') : 'WAITING',
          reason: online ? (inv ? 'REPORTED_INVENTORY' : 'INVENTORY_UNAVAILABLE') : 'DEVICE_OFFLINE',
        },
        {
          id: 'status',
          state: online ? 'SATISFIED' : 'WAITING',
          reason: online ? 'CURRENT_STATUS_REPORT' : 'STATUS_UNKNOWN',
        },
      ],
      acceptance_scope: 'NOT_EVALUATED_BY_DISCOVERY',
      hardware_acceptance: 'HARDWARE_UNVERIFIED',
      grants_control_authority: false,
    };
  }

  async pairingTickets(): Promise<DevicePairingTicketList> {
    return { tickets: [...this.tickets] };
  }

  async createPairingTicket(deviceId: string): Promise<CreatedDevicePairingTicket> {
    if (!isValidDeviceId(deviceId)) {
      throw new ApiError(400, 'Invalid device ID');
    }
    const now = Math.floor(Date.now() / 1000);
    const id = ++this.ticketCounter;
    const replaced = this.tickets.some((t) => t.device_id === deviceId);
    this.tickets = this.tickets.filter((t) => t.device_id !== deviceId);
    const ticket: DevicePairingTicket = {
      ticket_id: `mock-ticket-${String(id).padStart(3, '0')}`,
      device_id: deviceId,
      fingerprint: `sha256:mockpair${String(id).padStart(8, '0')}`,
      created_at: now,
      expires_at: now + 600,
    };
    this.tickets.unshift(ticket);
    return {
      pairing_code: `MOCK-PAIR-CODE-${String(id).padStart(4, '0')}`,
      ticket,
      replaced,
    };
  }

  async cancelPairingTicket(ticketId: string): Promise<CanceledDevicePairingTicket> {
    const ticket = this.tickets.find((t) => t.ticket_id === ticketId);
    if (!ticket) throw new ApiError(404, 'Pairing ticket not found');
    this.tickets = this.tickets.filter((t) => t.ticket_id !== ticketId);
    return { canceled: true, ticket };
  }

  async deviceCredentials(): Promise<DeviceCredentialList> {
    return {
      mode: 'per-device',
      credentials: this.credentials.map((c) => ({ ...c })),
    };
  }

  async rotateDeviceCredential(deviceId: string): Promise<IssuedDeviceCredential> {
    const now = Math.floor(Date.now() / 1000);
    const existing = this.credentials.find((c) => c.device_id === deviceId);
    const nextVersion = existing ? existing.version + 1 : 1;
    const updated: DeviceCredential = {
      device_id: deviceId,
      status: 'active',
      version: nextVersion,
      fingerprint: `sha256:mockrotv${String(nextVersion).padStart(8, '0')}`,
      created_at: existing?.created_at ?? now,
      updated_at: now,
      revoked_at: null,
    };
    this.credentials = [updated, ...this.credentials.filter((c) => c.device_id !== deviceId)];
    const prev = this.governanceEvents[this.governanceEvents.length - 1];
    const nextSeq = (prev?.seq ?? 0) + 1;
    this.governanceEvents.push({
      seq: nextSeq,
      occurred_at: now,
      action: 'device_credential.rotate',
      outcome: 'succeeded',
      actor_role: 'console',
      actor_subject: 'sub_mockops1',
      actor_fingerprint: 'sha256:0000mockconsole1',
      target_id: deviceId,
      details: { version: nextVersion, disconnected: true },
      prev_hash: prev ? prev.entry_hash : '0'.repeat(64),
      entry_hash: String(nextSeq).padStart(64, 'b'),
    });
    return {
      token: `mock-rotated-device-token-v${nextVersion}-synthetic`,
      credential: updated,
      disconnected: true,
    };
  }

  async revokeDeviceCredential(deviceId: string): Promise<RevokedDeviceCredential> {
    const now = Math.floor(Date.now() / 1000);
    const existing = this.credentials.find((c) => c.device_id === deviceId);
    if (!existing) throw new ApiError(404, 'Credential not found');
    const changed = existing.status !== 'revoked';
    const updated: DeviceCredential = {
      ...existing,
      status: 'revoked',
      updated_at: now,
      revoked_at: existing.revoked_at ?? now,
    };
    this.credentials = this.credentials.map((c) => (c.device_id === deviceId ? updated : c));
    return {
      credential: updated,
      changed,
      disconnected: changed,
    };
  }

  async ownedApprovals(): Promise<OwnedApprovals> {
    const now = Math.floor(Date.now() / 1000);
    return {
      schema_version: 1,
      scope: 'requester_owned',
      storage: 'PROCESS_LOCAL',
      generated_at: now,
      limit: 50,
      has_more: false,
      approvals: this.approvalList.map((a) => ({
        approval_id: a.approval_id,
        tool: a.tool,
        status: a.status,
        created_at: a.created_at,
        expires_at: a.created_at + 300,
        decided_at: a.status === 'pending' ? null : now,
        reason_summary: a.reason,
        arguments_summary: JSON.stringify(a.args_redacted),
        summary_truncated: false,
        payload_digest: '0'.repeat(64),
        task_id: null,
        withdrawable: a.status === 'pending',
      })),
    };
  }

  async withdrawApproval(id: string): Promise<OwnedApproval> {
    const item = this.approvalList.find((a) => a.approval_id === id);
    if (!item) throw new ApiError(404, 'Approval not found');
    const now = Math.floor(Date.now() / 1000);
    item.status = 'withdrawn';
    return {
      approval_id: item.approval_id,
      tool: item.tool,
      status: 'withdrawn',
      created_at: item.created_at,
      expires_at: item.created_at + 300,
      decided_at: now,
      reason_summary: item.reason,
      arguments_summary: JSON.stringify(item.args_redacted),
      summary_truncated: false,
      payload_digest: '0'.repeat(64),
      task_id: null,
      withdrawable: false,
    };
  }

  async approvals(): Promise<Approval[]> {
    return this.approvalList.map((a) => ({ ...a }));
  }

  async approve(id: string): Promise<Approval> {
    const item = this.approvalList.find((a) => a.approval_id === id);
    if (!item) throw new ApiError(404, 'Approval not found');
    item.status = 'approved';
    item.result_summary = 'Approved in synthetic mock mode';
    return { ...item };
  }

  async reject(id: string): Promise<Approval> {
    const item = this.approvalList.find((a) => a.approval_id === id);
    if (!item) throw new ApiError(404, 'Approval not found');
    item.status = 'rejected';
    item.result_summary = 'Rejected in synthetic mock mode';
    return { ...item };
  }

  async getLanguage(): Promise<LanguageSettings> {
    return {
      language: this.language,
      supported_languages: ['zh-CN', 'en-US'],
      default_language: 'zh-CN',
      scope: 'global',
      generation: this.languageGen,
      persisted: false,
    };
  }

  async setLanguage(language: string): Promise<LanguageSettings> {
    if (!['zh-CN', 'en-US'].includes(language)) {
      throw new ApiError(400, 'Unsupported language', 'unsupported_language');
    }
    const previous = this.language;
    const status = previous === language ? 'unchanged' : 'applied';
    if (status === 'applied') {
      this.language = language;
      this.languageGen += 1;
    }
    return {
      language: this.language,
      previous_language: previous,
      supported_languages: ['zh-CN', 'en-US'],
      default_language: 'zh-CN',
      scope: 'global',
      generation: this.languageGen,
      persisted: false,
      status,
    };
  }

  async getVoiceRuntime(): Promise<VoiceRuntimeStatus> {
    return {
      language: this.language,
      generation: this.languageGen,
      scope: 'global',
      queue_depth: 0,
      speaking: false,
      tts_provider_type: 'fake',
      asr_provider_type: 'unconfigured',
      tts: { provider: 'fake', locale: this.language },
      asr: { provider: 'unconfigured', locale: this.language },
      pack_version: 1,
      catalog_message_count: 0,
      audio_files_present: 0,
      audio_files_declared: 0,
      persisted: false,
      synth_enabled: false,
      tts_is_fake: true,
    };
  }

  async aiProfiles(): Promise<AiProfileCatalog> {
    const items = [
      {
        id: 'default-local',
        label: 'Mock Fast Default',
        model: 'mock-gpt-mini',
        configured: true,
        active: this.activeProfileId === 'default-local',
        breaker_state: 'closed',
        context_budget: {
          input_byte_limit: 57_344,
          estimated_input_token_limit: 28_672,
          reserved_output_tokens: 4_096,
          context_window_tokens: 32_768,
          window_source: 'DECLARED' as const,
          estimation: 'UTF8_BYTES_DIV_2' as const,
          token_counts_exact: false as const,
          guarantees_provider_fit: false as const,
        },
      },
      {
        id: 'reasoning-pro',
        label: 'Mock Reasoning Profile',
        model: 'mock-reasoner-v1',
        configured: true,
        active: this.activeProfileId === 'reasoning-pro',
        breaker_state: 'closed',
        context_budget: {
          input_byte_limit: 98_304,
          estimated_input_token_limit: 49_152,
          reserved_output_tokens: 4_096,
          context_window_tokens: 131_072,
          window_source: 'DECLARED' as const,
          estimation: 'UTF8_BYTES_DIV_2' as const,
          token_counts_exact: false as const,
          guarantees_provider_fit: false as const,
        },
      },
    ];
    return {
      active_profile_id: this.activeProfileId,
      fallback_order: ['default-local'],
      profiles: items,
      purpose_profiles: {
        DEFAULT_CHAT: 'default-local',
        FAST_CHAT: 'default-local',
        DEEP_REASONING: 'reasoning-pro',
        VOICE: 'default-local',
      },
      runtime_limits: {
        connection_timeout_s: 5,
        io_timeout_s: 30,
        exchange_deadline_s: 45,
        run_deadline_s: 90,
        max_concurrency: 4,
        retry_policy: 'NO_AUTOMATIC_RETRY',
      },
    };
  }

  async selectAiProfile(profileId: string): Promise<AiProfileCatalog> {
    if (!['default-local', 'reasoning-pro'].includes(profileId)) {
      throw new ApiError(404, 'Unknown profile');
    }
    this.activeProfileId = profileId;
    return this.aiProfiles();
  }

  async memories(
    params: { category?: string; query?: string; limit?: number } = {},
  ): Promise<CompanionMemoryList> {
    const q = (params.query ?? '').trim().toLowerCase();
    const filtered = this.memoryItems.filter((item) => {
      if (params.category && item.category !== params.category) return false;
      if (q && !`${item.key} ${item.summary}`.toLowerCase().includes(q)) return false;
      return true;
    });
    return {
      enabled: true,
      voice_mode: 'off',
      categories: ['profile', 'preference', 'fact', 'routine', 'note'],
      max_entries: 128,
      total_entries: this.memoryItems.length,
      pinned_entries: this.memoryItems.filter((m) => m.pinned).length,
      items: filtered.slice(0, params.limit ?? 50),
    };
  }

  async upsertMemory(
    req: CompanionMemoryUpsertRequest,
  ): Promise<{ item: CompanionMemoryItem; created?: boolean }> {
    const now = Math.floor(Date.now() / 1000);
    const idx = this.memoryItems.findIndex((m) => m.key === req.key.trim());
    const item: CompanionMemoryItem = {
      memory_id:
        idx >= 0
          ? this.memoryItems[idx].memory_id
          : `mem-mock-${String(now).slice(-4)}${String(this.memoryItems.length + 1).padStart(2, '0')}`,
      key: req.key.trim(),
      category: req.category,
      summary: req.summary.trim(),
      pinned: Boolean(req.pinned),
      updated_at: now,
    };
    if (idx >= 0) {
      this.memoryItems[idx] = item;
      return { item, created: false };
    }
    this.memoryItems.unshift(item);
    return { item, created: true };
  }

  async deleteMemory(
    memoryId: string,
  ): Promise<{ deleted: true; memory_id: string; key: string }> {
    const existing = this.memoryItems.find((m) => m.memory_id === memoryId);
    if (!existing) throw new ApiError(404, 'Memory item not found');
    this.memoryItems = this.memoryItems.filter((m) => m.memory_id !== memoryId);
    return { deleted: true, memory_id: existing.memory_id, key: existing.key };
  }

  async personality(): Promise<PersonalitySnapshot> {
    return {
      schema_version: 1,
      state: this.personaState.saved ? 'SAVED' : 'DEFAULT',
      preferences: { ...this.personaState.preferences },
      memory_id: this.personaState.memory_id,
      expires_at: this.personaState.expires_at,
      grants_control_authority: false,
      changes_voice_configuration: false,
    };
  }

  async savePersonality(
    preferences: PersonalityPreferences,
    retentionDays = 30,
  ): Promise<PersonalitySnapshot> {
    const checked = validatePersonalityPreferences(preferences);
    const now = Math.floor(Date.now() / 1000);
    const memId = this.personaState.memory_id ?? 'mem-mock-persona-01';
    this.personaState = {
      saved: true,
      preferences: checked,
      memory_id: memId,
      expires_at: now + retentionDays * 86_400,
    };
    return this.personality();
  }

  async taskInteraction(taskId: string): Promise<TaskInteraction> {
    const now = Math.floor(Date.now() / 1000);
    const pending = this.approvalList.filter((a) => a.status === 'pending');
    const interactionId = 'a'.repeat(32);
    const convId = 'conv-mock-interaction';
    const approvals: TaskInteraction['approvals'] = pending.slice(0, 2).map((a, idx) => ({
      approval_id: a.approval_id,
      tool: a.tool.replace(/\./g, '_'),
      status: a.status,
      decision: 'PENDING',
      execution: 'WAITING_APPROVAL',
      created_at: a.created_at,
      expires_at: a.created_at + 300,
      decided_at: null,
      step_id: `step-${String(idx + 1).padStart(32, '0')}`,
      step_index: idx + 1,
      round_index: 1,
      interaction_id: interactionId,
      conversation_id: convId,
      result_summary: a.result_summary ?? null,
      withdrawable: !taskId.startsWith('task-voice'),
    }));
    return {
      schema_version: 1,
      scope: 'CURRENT_OWNER_RETAINED',
      task_id: taskId,
      request_status: 'succeeded',
      interaction_state: approvals.length > 0 ? 'WAITING_APPROVAL' : 'RESPONSE_READY',
      generated_at: now,
      task_storage: 'PROCESS_LOCAL',
      approval_storage: 'PROCESS_LOCAL',
      interaction_id: approvals.length > 0 ? interactionId : null,
      conversation_id: approvals.length > 0 ? convId : null,
      correlation: approvals.length > 0 ? 'COMPLETE' : 'LEGACY_OR_NO_APPROVAL',
      has_more: false,
      approvals,
      effects_confirmed: false,
      automatic_resume: false,
      new_summary_allowed: false,
    };
  }

  async withdrawTaskApprovals(taskId: string): Promise<TaskInteraction> {
    for (const a of this.approvalList) {
      if (a.status === 'pending' && !taskId.startsWith('task-voice')) {
        a.status = 'withdrawn';
      }
    }
    return this.taskInteraction(taskId);
  }

  async recentWorkflows(): Promise<WorkflowRecentList> {
    return {
      schema_version: 1,
      scope: 'CURRENT_OWNER_RECENT',
      tasks: Array.from(this.workflows.values()).map((wf) => ({
        task_id: wf.task.task_id,
        status: wf.task.status,
        summary: wf.task.summary,
        updated_at: wf.task.updated_at,
      })),
    };
  }

  async getWorkflow(taskId: string): Promise<WorkflowSnapshot> {
    const found = this.workflows.get(taskId);
    if (!found) throw new ApiError(404, 'Workflow not found', 'WORKFLOW_NOT_FOUND');
    return JSON.parse(JSON.stringify(found)) as WorkflowSnapshot;
  }

  async workflowResult(taskId: string): Promise<WorkflowFinalResult> {
    const found = this.workflows.get(taskId);
    if (!found) throw new ApiError(404, 'Workflow not found', 'WORKFLOW_NOT_FOUND');
    const status = found.task.status as
      | 'admitted'
      | 'running'
      | 'succeeded'
      | 'failed'
      | 'cancelled'
      | 'uncertain';
    if (status === 'succeeded') {
      const text =
        `[Mock Complete Final Reply — ${taskId}]\n` +
        `Goal: ${found.plan?.goal ?? 'n/a'}\n` +
        `Completed ${found.completed_steps}/${found.total_steps} step(s). ` +
        'All secret patterns are redacted before persistence; software summaries do not establish hardware verification.';
      const chars = Array.from(text).length;
      const bytes = new TextEncoder().encode(text).byteLength;
      return {
        schema_version: 1,
        task_id: taskId,
        storage: found.storage,
        state: 'AVAILABLE',
        status: 'succeeded',
        text,
        text_chars: chars,
        text_bytes: bytes,
      };
    }
    const pending = status === 'admitted' || status === 'running';
    return {
      schema_version: 1,
      task_id: taskId,
      storage: found.storage,
      state: pending ? 'NOT_READY' : 'UNAVAILABLE',
      status,
      text: null,
      text_chars: null,
      text_bytes: null,
    };
  }

  async taskTrace(taskId: string): Promise<TaskTrace> {
    if (!this.workflows.has(taskId) && taskId !== 'mock-retained-chat-task') throw new ApiError(404, 'Mock task not retained');
    // This mock never executed a real workflow tool: do not invent evidence.
    return { schema_version: 1, task_id: taskId, scope: 'RETAINED_AUDIT', storage: 'PROCESS_LOCAL',
      generated_at: Date.now() / 1000, coverage: 'INCOMPLETE', coverage_reasons: ['NO_RETAINED_LINKED_EVIDENCE'], truncated: false, steps: [] };
  }

  async ownedTaskHistory(): Promise<OwnedTaskHistory> {
    const now = Date.now() / 1000;
    return { configured: false, tasks: [{ id: 'mock-retained-chat-task', kind: 'chat', status: 'uncertain', createdAt: now - 120,
      updatedAt: now - 60, summary: 'Synthetic interrupted request fixture', resultSummary: null,
      errorCategory: 'SYNTHETIC_INTERRUPTION', parentId: null }] };
  }

  private workflowIntent(req: WorkflowLaunchRequest, parent: string | null): string {
    const continued = req as WorkflowContinueRequest;
    return JSON.stringify([parent, req.goal, req.steps, req.remember ?? false, req.max_model_calls ?? 16,
      req.model_profile_id ?? null, req.device_id ?? null, req.review_each_step ?? false,
      continued.expected_revision ?? null, continued.skip_unconfirmed_step ?? false]);
  }

  private async retainedWorkflow(req: WorkflowLaunchRequest, parent: string | null): Promise<WorkflowLaunchReceipt | null> {
    const retained = this.workflowRequests.get(req.request_id);
    if (!retained) return null;
    if (retained.intent !== this.workflowIntent(req, parent)) throw new ApiError(409, 'Mock request identity already used', 'WORKFLOW_REQUEST_CONFLICT');
    return { state: 'RETAINED', workflow: await this.getWorkflow(retained.taskId) };
  }

  async getWorkflowByRequest(requestId: string): Promise<WorkflowSnapshot> {
    const retained = this.workflowRequests.get(requestId);
    if (!retained) throw new ApiError(404, 'Mock request not retained', 'WORKFLOW_NOT_FOUND');
    return this.getWorkflow(retained.taskId);
  }

  async launchWorkflow(req: WorkflowLaunchRequest): Promise<WorkflowLaunchReceipt> {
    if (req.steps.some(step => /^(stop|停止)$/i.test(step.trim()))) return { state: 'STOP_BYPASSED' };
    const retained = await this.retainedWorkflow(req, null);
    if (retained) return retained;
    const now = Math.floor(Date.now() / 1000);
    const taskId = `wf-mock-${String(++this.workflowSeq).padStart(3, '0')}`;
    const steps = req.steps.map((text, idx) => ({
      text,
      status: (idx === 0 ? 'done' : 'todo') as 'done' | 'todo',
    }));
    const allDone = steps.length === 1;
    const snap: WorkflowSnapshot = {
      schema_version: 1,
      task: {
        task_id: taskId,
        status: allDone ? 'succeeded' : 'uncertain',
        summary: allDone
          ? '[Mock] Workflow completed.'
          : '[Mock] Step 1 checkpointed; confirm remaining steps to continue.',
        updated_at: now,
        result_summary: '[Mock] First step returned. Check the synthetic checkpoint.',
        error_category: !allDone && req.review_each_step ? 'WORKFLOW_STEP_REVIEW_REQUIRED' : null,
      },
      model_calls: {
        used: 1,
        limit: req.max_model_calls ?? 16,
        source: 'CHECKPOINT',
      },
      requested_profile_id: req.model_profile_id ?? this.activeProfileId,
      response_profile_id: req.model_profile_id ?? this.activeProfileId,
      conversation_id: `workflow.${taskId}`,
      storage: 'PROCESS_LOCAL',
      revision: 1,
      plan: {
        goal: req.goal,
        steps,
      },
      completed_steps: 1,
      total_steps: steps.length,
      effects_confirmed: false,
      automatic_replay: false,
      review_each_step: req.review_each_step ?? false,
      state: allDone ? 'SUCCEEDED' : 'UNCERTAIN',
    };
    this.workflows.set(taskId, snap);
    this.workflowRequests.set(req.request_id, { taskId, intent: this.workflowIntent(req, null) });
    return { state: 'RUNNING', workflow: JSON.parse(JSON.stringify(snap)) as WorkflowSnapshot };
  }

  async continueWorkflow(
    taskId: string,
    req: WorkflowContinueRequest,
  ): Promise<WorkflowLaunchReceipt> {
    if (req.steps.some(step => /^(stop|停止)$/i.test(step.trim()))) return { state: 'STOP_BYPASSED' };
    const retained = await this.retainedWorkflow(req, taskId);
    if (retained) return retained;
    const parent = this.workflows.get(taskId);
    if (!parent) throw new ApiError(404, 'Workflow not found', 'WORKFLOW_NOT_FOUND');
    if (parent.revision !== req.expected_revision) {
      throw new ApiError(409, 'Workflow revision changed', 'WORKFLOW_CHANGED');
    }
    const now = Math.floor(Date.now() / 1000);
    const childId = `wf-mock-${String(++this.workflowSeq).padStart(3, '0')}`;
    const review = parent.review_each_step === true || req.review_each_step === true;
    const steps = req.steps.map((text, index) => ({ text, status: review && index > 0 ? 'todo' as const : 'done' as const }));
    const completed = steps.filter(step => step.status === 'done').length;
    const paused = completed < steps.length;
    const snap: WorkflowSnapshot = {
      schema_version: 1,
      task: {
        task_id: childId,
        status: paused ? 'uncertain' : 'succeeded',
        summary: `[Mock] Continued from ${taskId}; ${completed}/${steps.length} step(s) returned.`,
        updated_at: now,
        result_summary: '[Mock] A continued step returned.',
        parent_task_id: taskId,
        error_category: paused ? 'WORKFLOW_STEP_REVIEW_REQUIRED' : null,
      },
      model_calls: {
        used: completed,
        limit: req.max_model_calls ?? 16,
        source: 'CHECKPOINT',
      },
      requested_profile_id: req.model_profile_id ?? parent.requested_profile_id,
      response_profile_id: req.model_profile_id ?? parent.requested_profile_id,
      conversation_id: `workflow.${childId}`,
      storage: 'PROCESS_LOCAL',
      revision: 1,
      plan: {
        goal: req.goal,
        steps,
      },
      completed_steps: completed,
      total_steps: steps.length,
      effects_confirmed: false,
      automatic_replay: false,
      review_each_step: review,
      state: paused ? 'UNCERTAIN' : 'SUCCEEDED',
    };
    this.workflows.set(childId, snap);
    this.workflowRequests.set(req.request_id, { taskId: childId, intent: this.workflowIntent(req, taskId) });
    return { state: 'RUNNING', workflow: JSON.parse(JSON.stringify(snap)) as WorkflowSnapshot };
  }

  async cancelWorkflow(taskId: string): Promise<WorkflowSnapshot> {
    const found = this.workflows.get(taskId);
    if (!found) throw new ApiError(404, 'Workflow not found', 'WORKFLOW_NOT_FOUND');
    found.task.status = 'cancelled';
    found.task.summary = '[Mock] Cancelled by operator.';
    found.state = 'CANCEL_REQUESTED';
    found.cancellation_requested = true;
    return JSON.parse(JSON.stringify(found)) as WorkflowSnapshot;
  }

  async mobileVoiceAvailability(): Promise<MobileVoiceAvailability> {
    return { schema_version: 1, state: 'UNAVAILABLE', reason: 'ASR_UNAVAILABLE', basis: 'CONFIGURATION',
      microphone_verified: false, language: 'en-US', generation: 0, content_type: 'audio/mp4', codec: 'aac',
      max_encoded_bytes: 131072, max_decoded_bytes: 262144, max_recording_ms: 7000 };
  }

  async transcribeMobileDraft(): Promise<VoiceDraftTranscription> {
    throw new ApiError(501, 'Microphone recognition requires Live Mode', 'ASR_UNAVAILABLE');
  }

  async transcribePcm16Draft(pcm16Mono16k: Uint8Array): Promise<VoiceDraftTranscription> {
    if (pcm16Mono16k.byteLength < 3200 || pcm16Mono16k.byteLength % 2 !== 0) {
      throw new ApiError(422, 'Invalid PCM16 buffer', 'ASR_AUDIO_FORMAT');
    }
    return {
      schema_version: 1,
      mode: 'utterance',
      text: '[Mock ASR Draft] Check robot status',
      language: this.language === 'en-US' ? 'en-US' : 'zh-CN',
      generation: this.languageGen,
      received_bytes: pcm16Mono16k.byteLength,
      duration_ms: Math.floor(pcm16Mono16k.byteLength / 32),
    };
  }

  async fetchReplySpeechWav(
    text: string,
    language?: 'zh-CN' | 'en-US',
  ): Promise<VoiceSpeechWavResult> {
    if (!text.trim()) throw new ApiError(422, 'Empty speech text', 'TTS_INVALID_TEXT');
    const audio = new Uint8Array(6444), header = new DataView(audio.buffer);
    for (const [offset, text] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']] as const) {
      for (let index = 0; index < text.length; index++) audio[offset + index] = text.charCodeAt(index);
    }
    header.setUint32(4, 6436, true); header.setUint32(16, 16, true); header.setUint16(20, 1, true);
    header.setUint16(22, 1, true); header.setUint32(24, 16000, true); header.setUint32(28, 32000, true);
    header.setUint16(32, 2, true); header.setUint16(34, 16, true); header.setUint32(40, 6400, true);
    // Explicitly a short synthetic tone, not synthesized speech.
    for (let index = 0; index < 3200; index++) header.setInt16(44 + index * 2, Math.round(Math.sin(index * 2 * Math.PI * 440 / 16000) * 1800), true);
    return {
      ...validateReplyWav(audio),
      language: language ?? this.language,
      generation: this.languageGen,
    };
  }

  async deviceInteractionState(deviceId: string): Promise<DeviceInteractionState> {
    const target = this.deviceList.find((d) => d.device_id === deviceId);
    if (!target) throw new ApiError(404, 'Unknown device');
    return {
      schema_version: 1,
      generated_at: Math.floor(Date.now() / 1000),
      device_id: deviceId,
      mode: target.online ? 'SIMULATION' : 'OFFLINE',
      online: target.online,
      lease_status: target.lease_status ?? 'offline',
      control_session_id: target.control_session_id ?? null,
      connection_generation: target.connection_generation ?? null,
      recommended_preset: 'greet',
      auto_dispatched: false,
      hardware_verification: target.hardware_verification ?? 'UNVERIFIED',
      hardware_motion_verified: false,
      motion_gate: {
        dangerous_control_enabled: Boolean(target.dangerous_control_enabled),
        dangerous_control_reason: target.dangerous_control_reason ?? 'MOCK_SIMULATION_MODE',
        motion_fault: target.motion_fault ?? null,
        motion_recovery_required: target.motion_recovery_required ?? null,
        head_gesture_allowed: Boolean(target.online && target.dangerous_control_enabled),
        head_blocked_reason: target.dangerous_control_enabled
          ? null
          : (target.dangerous_control_reason ?? 'MOCK_SIMULATION_MODE'),
      },
    };
  }

  async runInteractionPreset(
    deviceId: string,
    presetId: InteractionPresetId,
    context: ControlContext,
  ): Promise<InteractionExecutionResult> {
    const target = this.deviceList.find((d) => d.device_id === deviceId);
    if (!target || !target.online) {
      throw new ApiError(404, `Device ${deviceId} is offline`);
    }
    if (
      context.control_session_id !== target.control_session_id ||
      context.connection_generation !== target.connection_generation
    ) {
      throw new ApiError(409, 'Control context stale', 'CONTROL_CONTEXT_STALE');
    }
    const faceMap: Record<InteractionPresetId, 'happy' | 'normal' | 'sleep'> = {
      greet: 'happy',
      acknowledge: 'happy',
      listening_focus: 'normal',
      thinking_pose: 'normal',
      calm_sleep: 'sleep',
    };
    await this.face(deviceId, faceMap[presetId]);
    return {
      schema_version: 1,
      device_id: deviceId,
      preset_id: presetId,
      mode: 'SIMULATION',
      degraded_face_only: !target.dangerous_control_enabled,
      head_gesture_status: target.dangerous_control_enabled ? 'executed' : 'skipped_safety_gate',
      head_gesture_skipped_reason: target.dangerous_control_enabled
        ? null
        : 'MOCK_SIMULATION_MODE',
      aborted_reason: null,
      steps: [
        {
          step: 'face',
          command_id: 'mock-cmd-face',
          action: `face.${faceMap[presetId]}`,
          status: 'executed',
          ok: true,
          error_code: null,
        },
      ],
      actuates_tracks: false,
      hardware_motion_verified: false,
    };
  }

  async deviceTimeline(
    params: {
      deviceId?: string | null;
      source?: TimelineSource;
      unacknowledgedOnly?: boolean;
      limit?: number;
    } = {},
  ): Promise<UnifiedTimelineResponse> {
    const now = Math.floor(Date.now() / 1000);
    const rawItems: UnifiedTimelineItem[] = [
      {
        notification_id: 'tl-000000000000000000000001',
        source: 'sentinel_alert',
        device_id: 'mock-coco-02',
        occurred_at: now - 180,
        clock_source: 'sentinel',
        severity: 'critical',
        status: 'ACTIVE',
        title: 'device_offline',
        summary: 'Synthetic heartbeat lease expired on mock-coco-02.',
        ephemeral: false,
        acknowledged: this.ackedTimelineIds.has('tl-000000000000000000000001'),
        acknowledged_at: this.ackedTimelineIds.has('tl-000000000000000000000001') ? now : null,
        acknowledged_note: null,
      },
      {
        notification_id: 'tl-000000000000000000000002',
        source: 'device_pki',
        device_id: 'mock-coco-01',
        occurred_at: now - 900,
        clock_source: 'pki_ledger',
        severity: 'info',
        status: 'ACTIVE',
        title: 'X.509 Device Certificate Enrolled',
        summary: 'Synthetic device certificate bound (expires in 75d).',
        ephemeral: false,
        acknowledged: this.ackedTimelineIds.has('tl-000000000000000000000002'),
        acknowledged_at: this.ackedTimelineIds.has('tl-000000000000000000000002') ? now : null,
        acknowledged_note: null,
      },
    ];
    const filtered = rawItems.filter((item) => {
      if (params.deviceId && item.device_id !== params.deviceId) return false;
      if (params.source && item.source !== params.source) return false;
      if (params.unacknowledgedOnly && item.acknowledged) return false;
      return true;
    });
    return {
      schema_version: 1,
      generated_at: now,
      device_id: params.deviceId ?? null,
      ack_persistence: 'bounded_memory',
      acknowledgment_grants_authority: false,
      source_states: {
        sentinel_alert: 'READY',
        device_event: 'READY',
        device_pki: 'READY',
        ota_governance: 'READY',
        live_registry: 'READY',
      },
      unacknowledged_count: rawItems.filter((i) => !i.acknowledged).length,
      items: filtered.slice(0, params.limit ?? 50),
    };
  }

  async acknowledgeTimeline(notificationIds: string[]): Promise<{
    schema_version: 1;
    ack_persistence: 'bounded_memory';
    acknowledged_count: number;
    acknowledgment_grants_authority: false;
  }> {
    notificationIds.forEach((id) => this.ackedTimelineIds.add(id));
    return {
      schema_version: 1,
      ack_persistence: 'bounded_memory',
      acknowledged_count: notificationIds.length,
      acknowledgment_grants_authority: false,
    };
  }

  async deviceOtaReadiness(
    deviceId: string,
    channel: 'stable' | 'candidate' | 'maintenance' = 'stable',
  ): Promise<DeviceOtaReadinessSummary> {
    const target = this.deviceList.find((d) => d.device_id === deviceId);
    const online = Boolean(target?.online);
    return {
      schema_version: 1,
      device_id: deviceId,
      device_source: online ? 'SIMULATION' : 'OFFLINE',
      channel,
      verdict: 'BLOCKED',
      blockers: online
        ? ['SIMULATION_SESSION_NOT_PHYSICAL_TARGET']
        : ['DEVICE_OFFLINE_OR_LEASE_EXPIRED'],
      version_status: 'UP_TO_DATE',
      observed_firmware: target?.firmware ?? null,
      device_update_authorized: false,
      auto_flash_enabled: false,
      hardware_ab_verified: false,
    };
  }

  async devicePkiCertificates(deviceId?: string): Promise<DevicePkiCertificateList> {
    const now = Math.floor(Date.now() / 1000);
    const all = [
      {
        serial_hex: '01ab00mockcert01',
        device_id: 'mock-coco-01',
        fingerprint_sha256: 'sha256:' + 'a'.repeat(64),
        status: 'active' as const,
        issued_at: now - 86400,
        not_after: now + 86400 * 75,
        expiring_soon: false,
        seconds_until_expiry: 86400 * 75,
        revoked_at: null,
        revocation_reason: null,
      },
    ];
    const filtered = deviceId ? all.filter((c) => c.device_id === deviceId) : all;
    return {
      schema_version: 1,
      configured: true,
      total: filtered.length,
      certificates: filtered,
    };
  }

  async operatorIdentity(): Promise<OperatorIdentityInfo> {
    const now = Math.floor(Date.now() / 1000);
    return {
      schema_version: 1,
      role: 'console',
      mode: 'subject',
      subject_id: 'sub-' + '0'.repeat(32),
      owner_key: 'subject:' + '0'.repeat(32),
      credential_fingerprint: 'sha256:0000mockoperator',
      credential_expires_at: now + 86400 * 30,
      voice_memory_scope: 'this_subject',
      control_scope: 'shared_robot_operator',
    };
  }

  async workflowRuntime(): Promise<WorkflowRuntimeStatus> {
    const activeCount = Array.from(this.workflows.values()).filter(
      (wf) => wf.task.status === 'running',
    ).length;
    return {
      schema_version: 1,
      scope: 'PROCESS_LOCAL',
      policy: {
        max_active: 4,
        timeout_s: 300,
        max_model_calls: 16,
      },
      active: activeCount,
      admitting: 0,
      available: Math.max(0, 4 - activeCount),
    };
  }

  async queryWorkflows(req: WorkflowQueryRequest = {}): Promise<WorkflowQueryPage> {
    const all = Array.from(this.workflows.values());
    const q = (req.query ?? '').trim().toLowerCase();
    const matched = all.filter((wf) => {
      if (req.status && wf.task.status !== req.status) return false;
      if (
        q &&
        !`${wf.task.task_id} ${wf.plan?.goal ?? ''} ${wf.task.summary ?? ''}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
    const offset = req.cursor && /^\d+$/.test(req.cursor) ? Number(req.cursor) : 0;
    const limit = Math.max(1, Math.min(50, req.limit ?? 10));
    const slice = matched.slice(offset, offset + limit);
    const hasMore = offset + limit < matched.length;
    return {
      tasks: slice.map((wf) => ({
        task_id: wf.task.task_id,
        kind: 'workflow' as const,
        status: wf.task.status,
        summary: wf.plan?.goal ?? wf.task.summary,
        updated_at: wf.task.updated_at,
        followup_available: false,
      })),
      has_more: hasMore,
      next_cursor: hasMore ? String(offset + limit) : null,
      total_matched: matched.length,
      retained_count: all.length,
    };
  }

  async openVoiceDraftSession(): Promise<VoiceDraftSessionInfo> {
    const sid = 'asrd-' + String(Date.now()).padStart(32, '0').slice(-32);
    const lang: 'zh-CN' | 'en-US' = this.language === 'en-US' ? 'en-US' : 'zh-CN';
    this.draftSessions.set(sid, { bytes: 0, chunks: 0, lang, gen: this.languageGen });
    return {
      schema_version: 1,
      session_id: sid,
      state: 'OPEN',
      language: lang,
      generation: this.languageGen,
      max_bytes: 262144,
      idle_ttl_s: 15,
      draft_only: true,
    };
  }

  async pushVoiceDraftChunk(
    sessionId: string,
    pcm16Chunk: Uint8Array,
  ): Promise<VoicePartialDraftChunk> {
    const sess = this.draftSessions.get(sessionId);
    if (!sess) throw new ApiError(404, 'Session not found', 'ASR_SESSION_NOT_FOUND');
    if (sess.gen !== this.languageGen) {
      this.draftSessions.delete(sessionId);
      throw new ApiError(409, 'Voice generation changed', 'ASR_STALE');
    }
    sess.bytes += pcm16Chunk.byteLength;
    sess.chunks += 1;
    return {
      schema_version: 1,
      session_id: sessionId,
      mode: 'partial',
      state: 'OPEN',
      partial_text: sess.chunks === 1 ? '[Mock Partial] Check...' : '[Mock Partial] Check robot status',
      partial_status: 'UPDATED',
      language: sess.lang,
      generation: sess.gen,
      chunk_count: sess.chunks,
      received_bytes: sess.bytes,
      duration_ms: Math.floor(sess.bytes / 32),
      draft_only: true,
    };
  }

  async finalizeVoiceDraftSession(sessionId: string): Promise<VoiceDraftTranscription> {
    const sess = this.draftSessions.get(sessionId);
    if (!sess) throw new ApiError(404, 'Session not found', 'ASR_SESSION_NOT_FOUND');
    this.draftSessions.delete(sessionId);
    if (sess.bytes < 3200) throw new ApiError(422, 'Audio too short', 'ASR_AUDIO_FORMAT');
    return {
      schema_version: 1,
      mode: 'utterance',
      text: '[Mock Final Draft] Check robot status',
      language: sess.lang,
      generation: sess.gen,
      received_bytes: sess.bytes,
      duration_ms: Math.floor(sess.bytes / 32),
    };
  }

  async cancelVoiceDraftSession(
    sessionId: string,
  ): Promise<{ schema_version: 1; session_id: string; cancelled: boolean }> {
    const existed = this.draftSessions.delete(sessionId);
    return { schema_version: 1, session_id: sessionId, cancelled: existed };
  }

  async sentinelNotifications(): Promise<SentinelNoticeFeed> {
    const now = Math.floor(Date.now() / 1000);
    return {
      schema_version: 1,
      state: 'READY',
      generated_at: now,
      retained_only: true,
      events: [
        {
          device_id: 'mock-coco-02',
          event_id: 'mock-rule-ev-1',
          rule_id: 'CONTROL_OFFLINE',
          summary: 'Synthetic Sentinel rule notice: mock-coco-02 lease expired.',
          severity: 'CRITICAL',
          status: 'ACTIVE',
          first_seen_at: now - 300,
          last_seen_at: now - 60,
          resolved_at: null,
          occurrence_count: 1,
        },
      ],
    };
  }

  async sentinelNoticeReceipts(): Promise<ServerNoticeReceipts> {
    return {
      schema_version: 1,
      owner: 'subject:' + '0'.repeat(32),
      persistence: 'bounded_memory',
      keys: [...this.syncedNoticeReceiptKeys],
      acknowledgment_grants_authority: false,
    };
  }

  async saveSentinelNoticeReceipts(keys: string[]): Promise<ServerNoticeReceipts> {
    this.syncedNoticeReceiptKeys = [...new Set(keys)].slice(-512);
    return this.sentinelNoticeReceipts();
  }

  async clearSentinelNoticeReceipts(): Promise<{
    schema_version: 1;
    owner: string;
    persistence: string;
    cleared: true;
  }> {
    this.syncedNoticeReceiptKeys = [];
    return {
      schema_version: 1,
      owner: 'subject:' + '0'.repeat(32),
      persistence: 'bounded_memory',
      cleared: true,
    };
  }

  async securityPosture(): Promise<SecurityPostureSummary> {
    const now = Math.floor(Date.now() / 1000);
    return {
      schema_version: 1,
      generated_at: now,
      overall_posture: 'HARDENED',
      operator_auth: {
        mode: 'managed_identities',
        all_roles_configured: true,
        invalid_roles: [],
      },
      device_trust: {
        credential_mode: 'per_device',
        mtls_required: true,
        pki_enrolled_required: true,
        pki_ready: true,
      },
      ota_governance: {
        catalog_configured: true,
        trusted_signing_keys_configured: true,
        auto_flash_enabled: false,
      },
      runtime_protections: {
        single_process_control_owner_safe: true,
        file_sandbox_enforced: true,
        ssrf_guard_enforced: true,
        http_security_headers_enabled: true,
        governance_mutation_rate_limit_per_min: 30,
        receipt_mutation_rate_limit_per_min: 60,
      },
      audit_and_persistence: {
        audit_mode: 'sqlite',
        governance_chain_mode: 'sqlite',
        governance_chain_valid: true,
        approval_persistence: 'sqlite',
        task_journal_persistence: 'sqlite',
        timeline_ack_persistence: 'sqlite',
      },
      warnings: [],
    };
  }

  async operationsBackupCoverage(): Promise<StoreCoverageSummary> {
    const now = Math.floor(Date.now() / 1000);
    return {
      schema_version: 1,
      generated_at: now,
      ops_configured: true,
      verdict: 'COMPLETE',
      last_snapshot: 'snapshot-20261127T080000Z-mock000000000001',
      last_completed_at: now - 1200,
      configured_count: 5,
      covered_count: 5,
      uncovered_stores: [],
      stores: [
        {
          store_id: 'sentinel',
          kind: 'sqlite',
          configured: true,
          present_on_disk: true,
          covered_by_ops_backup: true,
          ops_label: 'sentinel',
        },
        {
          store_id: 'audit',
          kind: 'sqlite',
          configured: true,
          present_on_disk: true,
          covered_by_ops_backup: true,
          ops_label: 'audit',
        },
        {
          store_id: 'governance_audit',
          kind: 'sqlite',
          configured: true,
          present_on_disk: true,
          covered_by_ops_backup: true,
          ops_label: 'governance_audit',
        },
        {
          store_id: 'device_pki',
          kind: 'sqlite',
          configured: true,
          present_on_disk: true,
          covered_by_ops_backup: true,
          ops_label: 'device_pki',
        },
        {
          store_id: 'ota_releases',
          kind: 'sqlite',
          configured: true,
          present_on_disk: true,
          covered_by_ops_backup: true,
          ops_label: 'ota_releases',
        },
      ],
    };
  }

  async operationsReadinessReport(): Promise<OperationsReadinessReport> {
    const now = Math.floor(Date.now() / 1000);
    return {
      schema_version: 1,
      generated_at: now,
      overall_readiness: 'ATTENTION_REQUIRED',
      attention_codes: ['HIL_HARDWARE_UNVERIFIED'],
      boundaries: {
        secrets_included: false,
        paths_included: false,
        hardware_safety_confirmed: false,
        acoustic_full_duplex_verified: false,
      },
      ai_and_voice: {
        ai_configured: false,
        ai_model_configured: true,
        asr_provider: 'unconfigured',
        tts_provider: 'fake_or_disabled',
      },
      security_summary: {
        overall_posture: 'HARDENED',
        operator_auth_mode: 'managed_identities',
        all_roles_configured: true,
        credential_mode: 'per_device',
        mtls_required: true,
        pki_ready: true,
        governance_chain_valid: true,
        single_process_control_owner_safe: true,
      },
      backup_summary: {
        ops_configured: true,
        verdict: 'COMPLETE',
        configured_count: 5,
        covered_count: 5,
        uncovered_stores: [],
        last_snapshot: 'snapshot-20261127T080000Z-mock000000000001',
        last_completed_at: now - 1200,
      },
      workflow_summary: {
        max_active: 4,
        timeout_s: 300,
        max_model_calls: 32,
        active: 0,
        admitting: 0,
        available: 4,
      },
      fleet_and_aec: {
        registered_devices: this.deviceList.length,
        online_devices: this.deviceList.filter((d) => d.online).length,
        status_current_online: this.deviceList.filter((d) => d.online).length,
        status_not_current_online: 0,
        motion_locked_devices: this.deviceList.filter((d) => d.dangerous_control_enabled === false)
          .length,
        aec_reported_online: 1,
        aec_stale_online: 0,
        aec_unknown_online: 0,
        aec_filtered_software_online: 1,
        aec_scope: 'SOFTWARE_SAMPLE',
      },
      mobile_push_summary: {
        active_subscriptions: 0,
        max_total: 256,
        relay_configured: false,
        grants_approval_or_control_authority: false,
      },
      hil_summary: {
        records: 0,
        durable: false,
        all_hardware_verified: false,
        not_passed_count: 4,
      },
      microphone_privacy_summary: {
        scope: 'DEVICE_REPORTED_SOFTWARE_GATE',
        includes_simulation: true,
        physical_power_verified: false,
        capture_permitted_online: Array.from(this.micMutedByDevice.values()).filter((m) => !m.muted)
          .length,
        muted_online: Array.from(this.micMutedByDevice.values()).filter((m) => m.muted).length,
        pending_online: 0,
        unavailable_online: 0,
        unknown_online: 0,
      },
    };
  }

  private buildMockPrivacy(dev: DeviceInfo): MicrophonePrivacy {
    const now = Math.floor(Date.now() / 1000);
    const mic = this.micMutedByDevice.get(dev.device_id);
    if (!dev.online || !dev.connection_generation) {
      return {
        schema_version: 1,
        device_id: dev.device_id,
        policy: 'EXPLICIT_CURRENT_CONNECTION',
        generation: null,
        source: 'OFFLINE',
        report_freshness: 'UNKNOWN',
        valid_for_ms: 0,
        backend_capture_allowed: false,
        reason: 'DEVICE_NOT_CURRENT',
        device_muted: null,
        device_confirmation: false,
        capture_owned: null,
        wake_permitted: false,
        last_known_muted: mic ? mic.muted : null,
        last_known_at: mic ? mic.acceptedAt : null,
        automatic_unmute: false,
        physical_microphone_power_verified: false,
        request: null,
      };
    }
    const muted = mic ? mic.muted : true;
    const reqId = mic?.requestId ?? '1'.repeat(32);
    const acceptedAt = mic?.acceptedAt ?? now - 10;
    return {
      schema_version: 1,
      device_id: dev.device_id,
      policy: 'EXPLICIT_CURRENT_CONNECTION',
      generation: dev.connection_generation,
      source: 'SIMULATION',
      report_freshness: 'CURRENT',
      valid_for_ms: 15_000,
      backend_capture_allowed: !muted,
      reason: !muted ? 'PERMISSION_CONFIRMED' : 'USER_REQUESTED_MUTE',
      device_muted: muted,
      device_confirmation: true,
      capture_owned: !muted,
      wake_permitted: false,
      last_known_muted: muted,
      last_known_at: acceptedAt,
      automatic_unmute: false,
      physical_microphone_power_verified: false,
      request: {
        request_id: reqId,
        muted,
        accepted_at: acceptedAt,
        delivery: 'sent',
        state: 'APPLIED',
        generation: dev.connection_generation,
      },
    };
  }

  async deviceVoiceHealth(deviceId: string): Promise<DeviceVoiceHealth> {
    const dev = this.deviceList.find((d) => d.device_id === deviceId);
    if (!dev) throw new ApiError(404, 'Unknown device');
    const now = Math.floor(Date.now() / 1000);
    const privacy = this.buildMockPrivacy(dev);
    const convState = this.voiceConvByDevice.get(deviceId) ?? { id: 'conv-0000000000000001' };
    return {
      device_id: deviceId,
      online: dev.online,
      voice: {
        state: dev.voice_state ?? 'SAFE_IDLE',
        pause_reason: dev.voice_pause_reason ?? 'NONE',
        autostart: true,
        muted: privacy.device_muted ?? true,
        mic_owned: privacy.capture_owned ?? false,
        utterances_started: 4,
        utterances_completed: 3,
        utterances_aborted: 1,
        interruptions: 1,
        last_error: null,
        aec: dev.voice_aec ?? 'SOFTWARE_CALIBRATED',
        aec_frontend: dev.online
          ? {
              freshness: 'REPORTED',
              report_age_ms: 140,
              max_report_age_ms: 5_000,
              scope: 'SOFTWARE_SAMPLE',
              transit_age_known: false,
              observation: {
                mode: 'FILTERED_SOFTWARE',
                domain_revision: 3,
                filtered_blocks: 128,
                bypassed_blocks: 0,
                rejected_calls: 0,
                invalidations: 0,
                aligned_samples: 640,
                max_span_samples: 1_600,
                counters_saturated: false,
                source_age_ms: 18,
                hardware_acoustic_verified: false,
                full_duplex_enabled: false,
              },
            }
          : {
              freshness: 'UNKNOWN',
              report_age_ms: null,
              max_report_age_ms: null,
              scope: 'SOFTWARE_SAMPLE',
              transit_age_known: false,
              observation: null,
            },
        vad_tuning: 'DEFAULT',
        duplex_mode: 'HALF_DUPLEX_GATED',
      },
      microphone_privacy: privacy,
      conversation: {
        conversation_id: convState.id,
        ...(convState.sharedChat ? { shared_chat: convState.sharedChat } : {}),
        turns: [
          {
            turn_id: 'vturn-mock-02',
            transcript: 'Check battery and posture',
            reply_text: 'Telemetry nominal. Standing by in safe idle.',
            status: 'completed',
            stage: 'playback',
            task_id: 'task-voice-mock-02',
            approval_ids: [],
            pending_approval_count: 0,
            audio_sent: true,
            tts_segments_dispatched: 2,
            tts_segments_played: 2,
            tts_stream_complete: true,
            tool_calls: 0,
            started_at: now - 25,
          },
          {
            turn_id: 'vturn-mock-01',
            transcript: 'Read full system diagnostics',
            reply_text: 'Starting summary; interrupted by new utterance before segment 2 played.',
            status: 'interrupted',
            audio_sent: true,
            tts_segments_dispatched: 2,
            tts_segments_played: 1,
            tts_stream_complete: false,
            tool_calls: null,
            started_at: now - 90,
          },
        ],
      },
    };
  }

  async controlDeviceMicrophone(
    deviceId: string,
    muted: boolean,
    context: ControlContext,
  ): Promise<MicrophoneControlReceipt> {
    const dev = this.deviceList.find((d) => d.device_id === deviceId);
    if (!dev || !dev.online) throw new ApiError(409, 'Device offline', 'VOICE_MICROPHONE_UNAVAILABLE');
    const checked = readControlContext(context);
    if (
      !checked ||
      checked.control_session_id !== dev.control_session_id ||
      checked.connection_generation !== dev.connection_generation
    ) {
      throw new ApiError(409, 'Control context stale', 'CONTROL_CONTEXT_STALE');
    }
    const now = Math.floor(Date.now() / 1000);
    const reqId = String(now).padStart(32, muted ? 'c' : 'd').slice(0, 32);
    this.micMutedByDevice.set(deviceId, { muted, requestId: reqId, acceptedAt: now });
    return {
      schema_version: 1,
      device_id: deviceId,
      requested_muted: muted,
      generation: checked.connection_generation,
      request_id: reqId,
      control_delivery: 'sent',
      device_application_confirmed: false,
      automatic_session_resume: false,
      physical_microphone_disabled_confirmed: false,
      privacy: this.buildMockPrivacy(dev),
    };
  }

  async continueDeviceVoiceConversation(
    deviceId: string,
    sourceConversationId: string,
    expectedConversationId: string | null,
    context: ControlContext,
    maxPairs = 2,
  ): Promise<VoiceConversationHandoff> {
    const dev = this.deviceList.find((d) => d.device_id === deviceId);
    if (!dev || !dev.online) throw new ApiError(409, 'Device offline', 'CONTROL_CONTEXT_STALE');
    const checked = readControlContext(context);
    if (
      !checked ||
      checked.control_session_id !== dev.control_session_id ||
      checked.connection_generation !== dev.connection_generation
    ) {
      throw new ApiError(409, 'Control context stale', 'CONTROL_CONTEXT_STALE');
    }
    if (expectedConversationId !== null && !validVoiceConversationId(expectedConversationId)) {
      throw new ApiError(400, 'Invalid expected conversation ID', 'VOICE_CONTINUE_INVALID');
    }
    const currentConv = this.voiceConvByDevice.get(deviceId)?.id ?? null;
    if (expectedConversationId !== currentConv) {
      throw new ApiError(409, 'Voice conversation changed', 'VOICE_CONVERSATION_CHANGED');
    }
    const transcript = this.transcripts.get(sourceConversationId);
    if (!transcript) {
      throw new ApiError(404, 'Saved conversation not found', 'CHAT_HISTORY_NOT_FOUND');
    }
    const pairCount = Math.min(maxPairs, Math.floor(transcript.messages.length / 2));
    if (pairCount < 1) {
      throw new ApiError(409, 'Complete saved text exchange required', 'VOICE_HISTORY_EMPTY');
    }
    const now = Math.floor(Date.now() / 1000);
    const nextConvId = `conv-${String(this.handoffSeq++).padStart(16, '0')}`;
    const shared = {
      conversation_id: sourceConversationId,
      pairs: pairCount,
      status: 'READY' as const,
    };
    this.voiceConvByDevice.set(deviceId, { id: nextConvId, sharedChat: shared });
    return {
      device_id: deviceId,
      reset: true,
      conversation: {
        device_id: deviceId,
        conversation_id: nextConvId,
        created_at: now,
        updated_at: now,
        turns: pairCount * 2,
        utterances: 0,
        language: null,
        shared_chat: shared,
      },
      cancelled_turn: false,
      discarded_captures: 0,
      audio_cancel_requested: 0,
      device_notice: 'sent',
      continued_from: sourceConversationId,
      imported_pairs: pairCount,
    };
  }

  async voiceTask(taskId: string): Promise<VoiceTaskSnapshot> {
    const cancelled = this.cancelledVoiceTasks.has(taskId);
    const now = Math.floor(Date.now() / 1000);
    return {
      schema_version: 1,
      task_id: taskId,
      request_status: cancelled ? 'uncertain' : 'succeeded',
      interaction_state: cancelled ? 'UNCERTAIN_OUTCOME' : 'COMPLETED',
      updated_at: now - 5,
      new_summary_allowed: true,
      automatic_execution: false,
      automatic_audio_replay: false,
      approvals: [],
      task: {
        task_id: taskId,
        status: cancelled ? 'uncertain' : 'succeeded',
        error_category: cancelled ? 'USER_CANCELLED' : null,
        voice: {
          schema_version: 1,
          device_id: 'mock-coco-01',
          generation: 4,
          capture_id: 'cap-mock-02',
          interaction_id: '2'.repeat(32),
          voice_trace_id: 'vtrace-mock-02',
          conversation_id: this.voiceConvByDevice.get('mock-coco-01')?.id ?? 'conv-0000000000000001',
          phase: cancelled ? 'cancelled' : 'playback',
          provider: 'matcha-local',
          audio_sent: true,
          playback_observed: !cancelled,
          model_started: true,
          truncated: false,
          audio_ids: ['aud-mock-01'],
          tts_ids: ['tts-mock-01'],
          approval_ids: [],
          tool_call_ids: [],
          model_request_ids: ['mreq-mock-01'],
          phases: [
            { sequence: 1, phase: 'asr', elapsed_ms: 48 },
            { sequence: 2, phase: 'llm', elapsed_ms: 190 },
            { sequence: 3, phase: 'tts', elapsed_ms: 82 },
            { sequence: 4, phase: cancelled ? 'cancelled' : 'playback', elapsed_ms: 340 },
          ],
          metrics: {
            asr_ms: 48,
            llm_ms: 190,
            tts_ms: 82,
            total_ms: 340,
            ...(cancelled ? { cancel_ms: 12 } : {}),
          },
        },
      },
    };
  }

  async cancelVoiceTask(taskId: string): Promise<VoiceTaskSnapshot> {
    this.cancelledVoiceTasks.add(taskId);
    return this.voiceTask(taskId);
  }

  async deviceOtaOperator(deviceId: string): Promise<OtaOperatorState> {
    const dev = this.deviceList.find((d) => d.device_id === deviceId);
    if (!dev) throw new ApiError(404, 'Unknown device');
    return {
      enabled: false,
      real_device_writes_enabled: false,
      automatic_replay: false,
      latest: null,
      device: dev.online
        ? {
            source: 'CURRENT_DEVICE_REPORT',
            generation: dev.connection_generation ?? 1,
            age_ms: 320,
            physical_verified: false,
            observation: {
              boot_status: 'MANAGED_RECEIVE_READY',
              operation_id: null,
              context: null,
              receive: {
                state: 'NOT_RUN',
                phase: 'UNKNOWN',
                result: 'UNKNOWN',
                transaction_id: 'UNKNOWN',
                activation_window_ms: null,
                download: null,
              },
            },
          }
        : {
            source: 'UNAVAILABLE',
            generation: 0,
            age_ms: null,
            physical_verified: false,
            observation: null,
          },
    };
  }

  async securityGovernanceLog(limit = 100): Promise<SecurityGovernanceLog> {
    const bounded = Math.max(1, Math.min(500, Math.trunc(limit)));
    return {
      schema_version: 1,
      persistence: 'bounded_memory',
      chain_valid: true,
      retained_count: this.governanceEvents.length,
      events: this.governanceEvents.slice(-bounded).map((e) => ({ ...e })),
    };
  }

  async securityGovernanceMemory(limit = 100): Promise<GovernanceMemoryLog> {
    const bounded = Math.max(1, Math.min(500, Math.trunc(limit)));
    const slice = this.governanceEvents.slice(-bounded);
    return {
      schema_version: 1,
      scope: 'PROCESS_LIFETIME',
      history_complete: false,
      persistence: 'bounded_memory',
      chain_valid: true,
      retained_count: slice.length,
      evicted_count: 0,
      durable_write_unconfirmed_count: 0,
      retained_unconfirmed_count: 0,
      counter_saturated: false,
      observations: slice.map((e) => ({
        persistence_state: 'UNCONFIGURED' as const,
        event: { ...e },
      })),
    };
  }

  async toolAudit(): Promise<AuditStreamRecord[]> {
    const now = Math.floor(Date.now() / 1000);
    return [
      {
        audit_id: 'mock-tool-aud-001',
        timestamp: now - 180,
        tool: 'device.beep',
        category: 'safe',
        decision: 'executed',
        result_summary: 'Synthetic beep ok',
      },
    ];
  }

  async approvalAudit(): Promise<AuditStreamRecord[]> {
    return this.approvalList.map((a) => ({
      approval_id: a.approval_id,
      tool: a.tool,
      decision: a.status,
      timestamp: a.created_at,
      request_reason: a.reason,
    }));
  }

  async mobilePushStatus(): Promise<MobilePushStatus> {
    return {
      schema_version: 1,
      relay_configured: false,
      apns_configured: false,
      fcm_configured: false,
      delivery_mode: 'FOREGROUND_DIGEST_ONLY',
      persistence: 'bounded_memory',
      supported_categories: ['approval_pending', 'sentinel_critical', 'workflow_terminal'],
      grants_approval_or_control_authority: false,
      registrations: this.pushRegistrations.map((r) => ({ ...r, categories: [...r.categories] })),
    };
  }

  async registerMobilePush(
    body: MobilePushRegistrationInput,
  ): Promise<MobilePushRegistrationReceipt> {
    if (
      (body.platform !== 'ios' && body.platform !== 'android') ||
      !/^[\x21-\x7e]{16,512}$/.test(body.push_token)
    ) {
      throw new ApiError(400, 'Invalid push token', 'PUSH_TOKEN_INVALID');
    }
    const now = Math.floor(Date.now() / 1000);
    // Deterministic synthetic 64-hex fingerprint without retaining raw push_token
    let hashAcc = 2166136261;
    for (let i = 0; i < body.push_token.length; i++) {
      hashAcc ^= body.push_token.charCodeAt(i);
      hashAcc = Math.imul(hashAcc, 16777619) >>> 0;
    }
    const hex8 = hashAcc.toString(16).padStart(8, '0');
    const fp = `sha256:${hex8.repeat(8)}`;
    const cats: MobilePushCategory[] =
      body.categories && body.categories.length > 0
        ? [...new Set(body.categories)]
        : ['approval_pending', 'sentinel_critical', 'workflow_terminal'];

    const existing = this.pushRegistrations.find((r) => r.token_fingerprint === fp);
    if (existing) {
      existing.platform = body.platform;
      existing.categories = cats;
      existing.device_label = body.device_label?.trim() || null;
      existing.updated_at = now;
      existing.expires_at = now + (body.ttl_s ?? 30 * 86_400);
      return {
        schema_version: 1,
        created: false,
        relay_configured: false,
        apns_configured: false,
        fcm_configured: false,
        delivery_mode: 'FOREGROUND_DIGEST_ONLY',
        persistence: 'bounded_memory',
        supported_categories: ['approval_pending', 'sentinel_critical', 'workflow_terminal'],
        grants_approval_or_control_authority: false,
        registration: { ...existing, categories: [...existing.categories] },
      };
    }

    const regId = `pushreg-${String(this.pushSeq++).padStart(32, '0')}`;
    const record: MobilePushRegistration = {
      registration_id: regId,
      platform: body.platform,
      token_fingerprint: fp,
      categories: cats,
      device_label: body.device_label?.trim() || null,
      created_at: now,
      updated_at: now,
      expires_at: now + (body.ttl_s ?? 30 * 86_400),
    };
    this.pushRegistrations.unshift(record);
    return {
      schema_version: 1,
      created: true,
      relay_configured: false,
      apns_configured: false,
      fcm_configured: false,
      delivery_mode: 'FOREGROUND_DIGEST_ONLY',
      persistence: 'bounded_memory',
      supported_categories: ['approval_pending', 'sentinel_critical', 'workflow_terminal'],
      grants_approval_or_control_authority: false,
      registration: { ...record, categories: [...record.categories] },
    };
  }

  async revokeMobilePush(
    registrationId: string,
  ): Promise<{ schema_version: 1; revoked: true; registration_id: string }> {
    const idx = this.pushRegistrations.findIndex((r) => r.registration_id === registrationId);
    if (idx < 0) throw new ApiError(404, 'Not found', 'PUSH_REGISTRATION_NOT_FOUND');
    this.pushRegistrations.splice(idx, 1);
    return { schema_version: 1, revoked: true, registration_id: registrationId };
  }

  async mobilePushDigest(): Promise<MobilePushDigest> {
    const now = Math.floor(Date.now() / 1000);
    const pending = this.approvalList.filter((a) => a.status === 'pending');
    const terminalWf = Array.from(this.workflows.values()).filter((w) =>
      ['succeeded', 'failed', 'cancelled', 'uncertain'].includes(w.task.status),
    );
    return {
      schema_version: 1,
      generated_at: now,
      delivery_mode: 'FOREGROUND_DIGEST_ONLY',
      relay_configured: false,
      grants_approval_or_control_authority: false,
      owned_pending_approvals: {
        count: pending.length,
        has_more: false,
        items: pending.map((p) => ({
          approval_id: p.approval_id,
          tool: p.tool,
          expires_at: p.created_at + 300,
        })),
      },
      active_sentinel_critical: {
        count: 1,
        items: [
          {
            device_id: 'mock-coco-02',
            event_id: 'mock-rule-ev-1',
            rule_id: 'CONTROL_OFFLINE',
            last_seen_at: now - 60,
          },
        ],
      },
      recent_terminal_workflows: {
        count: terminalWf.length,
        items: terminalWf.map((w) => ({
          task_id: w.task.task_id,
          status: w.task.status,
          updated_at: w.task.updated_at,
        })),
      },
    };
  }
}
