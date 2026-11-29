import type {
  AiProfileCatalog,
  Approval,
  AuditStreamRecord,
  CanceledDevicePairingTicket,
  ChatCancellation,
  ChatResponse,
  CompanionMemoryItem,
  CompanionMemoryList,
  CompanionMemoryUpsertRequest,
  ControlContext,
  ConversationList,
  CreatedDevicePairingTicket,
  DeviceCredentialList,
  DeviceInfo,
  DeviceInteractionState,
  DeviceOtaReadinessSummary,
  DevicePairingTicketList,
  DevicePkiCertificateList,
  DeviceVoiceHealth,
  HealthInfo,
  InteractionExecutionResult,
  InteractionPresetId,
  IssuedDeviceCredential,
  LanguageSettings,
  MotionAction,
  MotionCommandResponse,
  OperationsReadinessReport,
  OperatorIdentityInfo,
  OwnedApproval,
  OwnedApprovals,
  RevokedDeviceCredential,
  SavedTranscript,
  SecurityGovernanceLog,
  SecurityPostureSummary,
  SentinelNoticeFeed,
  ServerNoticeReceipts,
  StoreCoverageSummary,
  TimelineSource,
  UnifiedTimelineResponse,
  VoiceDraftSessionInfo,
  VoiceDraftTranscription,
  VoicePartialDraftChunk,
  VoiceRuntimeStatus,
  VoiceSpeechWavResult,
  WorkflowContinueRequest,
  WorkflowFinalResult,
  WorkflowLaunchRequest,
  WorkflowQueryPage,
  WorkflowQueryRequest,
  WorkflowRecentList,
  WorkflowRuntimeStatus,
  WorkflowSnapshot,
} from '@coco/protocol';

export interface ChatRequestOptions {
  requestId?: string;
  modelProfileId?: string | null;
  maxModelCalls?: number;
  signal?: AbortSignal;
}

export interface CoCoClient {
  readonly mode: 'live' | 'mock';

  // Connection & health
  health(signal?: AbortSignal): Promise<HealthInfo>;

  // Chat & optional server-side conversation history
  chat(
    text: string,
    deviceId?: string,
    conversationId?: string,
    options?: ChatRequestOptions,
  ): Promise<ChatResponse>;
  cancelChatRequest(requestId: string, signal?: AbortSignal): Promise<ChatCancellation>;
  chatConversations(signal?: AbortSignal): Promise<ConversationList>;
  chatConversation(id: string, signal?: AbortSignal): Promise<SavedTranscript>;
  deleteChatConversation(id: string, signal?: AbortSignal): Promise<{ deleted: true }>;

  // Device status & bounded control
  devices(signal?: AbortSignal): Promise<DeviceInfo[]>;
  /**
   * Independent emergency STOP endpoint (`POST /api/devices/{id}/motion/stop`).
   * Deliberately omits `X-CoCo-Control-*` precondition headers so stale UI
   * snapshots never block an emergency stop. Never fabricates success locally.
   */
  emergencyStop(deviceId: string, signal?: AbortSignal): Promise<MotionCommandResponse>;
  motion(
    deviceId: string,
    action: MotionAction,
    context?: ControlContext,
    signal?: AbortSignal,
  ): Promise<MotionCommandResponse>;
  face(
    deviceId: string,
    expression: 'normal' | 'happy' | 'sleep' | 'error',
    context?: ControlContext,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>>;
  beep(
    deviceId: string,
    context?: ControlContext,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>>;

  // Device pairing tickets (console role)
  pairingTickets(signal?: AbortSignal): Promise<DevicePairingTicketList>;
  createPairingTicket(deviceId: string, signal?: AbortSignal): Promise<CreatedDevicePairingTicket>;
  cancelPairingTicket(ticketId: string, signal?: AbortSignal): Promise<CanceledDevicePairingTicket>;

  // Device credential lifecycle (console role)
  deviceCredentials(signal?: AbortSignal): Promise<DeviceCredentialList>;
  rotateDeviceCredential(deviceId: string, signal?: AbortSignal): Promise<IssuedDeviceCredential>;
  revokeDeviceCredential(deviceId: string, signal?: AbortSignal): Promise<RevokedDeviceCredential>;

  // Approvals (requester withdrawal uses console token; approve/reject use approver token)
  ownedApprovals(signal?: AbortSignal): Promise<OwnedApprovals>;
  withdrawApproval(id: string, signal?: AbortSignal): Promise<OwnedApproval>;
  approvals(signal?: AbortSignal): Promise<Approval[]>;
  approve(id: string, signal?: AbortSignal): Promise<Approval>;
  reject(id: string, signal?: AbortSignal): Promise<Approval>;

  // Language & read-only voice runtime status
  getLanguage(signal?: AbortSignal): Promise<LanguageSettings>;
  setLanguage(language: string, signal?: AbortSignal): Promise<LanguageSettings>;
  getVoiceRuntime(signal?: AbortSignal): Promise<VoiceRuntimeStatus>;

  // Multi-model AI profiles
  aiProfiles(signal?: AbortSignal): Promise<AiProfileCatalog>;
  selectAiProfile(profileId: string, signal?: AbortSignal): Promise<AiProfileCatalog>;

  // Structured companion memory (data-only context; never re-authorizes actions)
  memories(
    params?: { category?: string; query?: string; limit?: number },
    signal?: AbortSignal,
  ): Promise<CompanionMemoryList>;
  upsertMemory(
    req: CompanionMemoryUpsertRequest,
    signal?: AbortSignal,
  ): Promise<{ item: CompanionMemoryItem; created?: boolean }>;
  deleteMemory(
    memoryId: string,
    signal?: AbortSignal,
  ): Promise<{ deleted: true; memory_id: string; key: string }>;

  // Bounded multi-step workflows
  recentWorkflows(signal?: AbortSignal): Promise<WorkflowRecentList>;
  getWorkflow(taskId: string, signal?: AbortSignal): Promise<WorkflowSnapshot>;
  workflowResult(taskId: string, signal?: AbortSignal): Promise<WorkflowFinalResult>;
  launchWorkflow(req: WorkflowLaunchRequest, signal?: AbortSignal): Promise<WorkflowSnapshot>;
  continueWorkflow(
    taskId: string,
    req: WorkflowContinueRequest,
    signal?: AbortSignal,
  ): Promise<WorkflowSnapshot>;
  cancelWorkflow(taskId: string, signal?: AbortSignal): Promise<WorkflowSnapshot>;

  // Private bounded voice draft ASR & validated WAV speech synthesis
  transcribePcm16Draft(
    pcm16Mono16k: Uint8Array,
    signal?: AbortSignal,
  ): Promise<VoiceDraftTranscription>;
  fetchReplySpeechWav(
    text: string,
    language?: 'zh-CN' | 'en-US',
    signal?: AbortSignal,
  ): Promise<VoiceSpeechWavResult>;

  // Coordinated safe device interaction presets, unified timeline, OTA & PKI governance
  deviceInteractionState(
    deviceId: string,
    signal?: AbortSignal,
  ): Promise<DeviceInteractionState>;
  runInteractionPreset(
    deviceId: string,
    presetId: InteractionPresetId,
    context: ControlContext,
    options?: { allowDegradedFaceOnly?: boolean; includeBeep?: boolean },
    signal?: AbortSignal,
  ): Promise<InteractionExecutionResult>;
  deviceTimeline(
    params?: {
      deviceId?: string | null;
      source?: TimelineSource;
      unacknowledgedOnly?: boolean;
      limit?: number;
    },
    signal?: AbortSignal,
  ): Promise<UnifiedTimelineResponse>;
  acknowledgeTimeline(
    notificationIds: string[],
    note?: string,
    signal?: AbortSignal,
  ): Promise<{
    schema_version: 1;
    ack_persistence: 'sqlite' | 'bounded_memory';
    acknowledged_count: number;
    acknowledgment_grants_authority: false;
  }>;
  deviceOtaReadiness(
    deviceId: string,
    channel?: 'stable' | 'candidate' | 'maintenance',
    signal?: AbortSignal,
  ): Promise<DeviceOtaReadinessSummary>;
  devicePkiCertificates(
    deviceId?: string,
    signal?: AbortSignal,
  ): Promise<DevicePkiCertificateList>;

  // Verified operator identity & credential validity window
  operatorIdentity(signal?: AbortSignal): Promise<OperatorIdentityInfo>;

  // Workflow resource limits & signed-cursor history search
  workflowRuntime(signal?: AbortSignal): Promise<WorkflowRuntimeStatus>;
  queryWorkflows(
    req?: WorkflowQueryRequest,
    signal?: AbortSignal,
  ): Promise<WorkflowQueryPage>;

  // Progressive partial ASR draft sessions
  openVoiceDraftSession(signal?: AbortSignal): Promise<VoiceDraftSessionInfo>;
  pushVoiceDraftChunk(
    sessionId: string,
    pcm16Chunk: Uint8Array,
    signal?: AbortSignal,
  ): Promise<VoicePartialDraftChunk>;
  finalizeVoiceDraftSession(
    sessionId: string,
    signal?: AbortSignal,
  ): Promise<VoiceDraftTranscription>;
  cancelVoiceDraftSession(
    sessionId: string,
    signal?: AbortSignal,
  ): Promise<{ schema_version: 1; session_id: string; cancelled: boolean }>;

  // Sentinel rule notice feed & owner-scoped server read receipts
  sentinelNotifications(signal?: AbortSignal): Promise<SentinelNoticeFeed>;
  sentinelNoticeReceipts(signal?: AbortSignal): Promise<ServerNoticeReceipts>;
  saveSentinelNoticeReceipts(
    keys: string[],
    signal?: AbortSignal,
  ): Promise<ServerNoticeReceipts>;
  clearSentinelNoticeReceipts(
    signal?: AbortSignal,
  ): Promise<{ schema_version: 1; owner: string; persistence: string; cleared: true }>;

  // Read-only deployment security posture (console) & independent audit streams (audit)
  securityPosture(signal?: AbortSignal): Promise<SecurityPostureSummary>;
  operationsBackupCoverage(signal?: AbortSignal): Promise<StoreCoverageSummary>;
  operationsReadinessReport(signal?: AbortSignal): Promise<OperationsReadinessReport>;
  deviceVoiceHealth(deviceId: string, signal?: AbortSignal): Promise<DeviceVoiceHealth>;
  securityGovernanceLog(limit?: number, signal?: AbortSignal): Promise<SecurityGovernanceLog>;
  toolAudit(signal?: AbortSignal): Promise<AuditStreamRecord[]>;
  approvalAudit(signal?: AbortSignal): Promise<AuditStreamRecord[]>;
}

/**
 * Phase-2 unimplemented mobile capability placeholders.
 * Explicitly marked as `not_implemented` so UI and downstream agents never
 * misrepresent voice capture, audio playback, or push notifications as ready.
 */
export interface UnimplementedCapabilityDescriptor {
  readonly capability: 'mobile_voice_input' | 'mobile_audio_playback' | 'push_notifications';
  readonly status: 'not_implemented';
  readonly todo: string;
}

export const PHASE1_UNIMPLEMENTED_CAPABILITIES: readonly UnimplementedCapabilityDescriptor[] = [
  {
    capability: 'mobile_voice_input',
    status: 'not_implemented',
    todo: 'TODO(phase-2): Bind native microphone capture and streaming ASR transport once mobile audio permissions and backend mobile voice ingress are approved.',
  },
  {
    capability: 'mobile_audio_playback',
    status: 'not_implemented',
    todo: 'TODO(phase-2): Implement native TTS/pack audio playback via expo-av / expo-audio with interruption handling.',
  },
  {
    capability: 'push_notifications',
    status: 'not_implemented',
    todo: 'TODO(phase-2): Add opt-in APNs/FCM push token registration for approval alerts once CoCo backend notification gateway is specified.',
  },
];
