import {
  controlContextHeaders,
  isValidDeviceId,
  readAecFrontendReport,
  readApprovalDecision,
  readApprovals,
  readChatCancellation,
  readControlContext,
  readDeviceOnboarding,
  readDeviceSpeakerStatus,
  readDisplayObservation,
  readGovernanceMemoryLog,
  readMicrophoneControl,
  readMicrophonePrivacy,
  readOtaOperatorState,
  readOwnedApprovals,
  readExactJson,
  readVoiceConversationHandoff,
  readVoiceTask,
  validVoiceConversationId,
  readWorkflowSnapshot,
  readWorkflowLaunch,
  readWorkflowCancellation,
  readRecentWorkflows,
  readSentinelNotices,
  readReplyWav,
  readAiTurnUsage,
  readChatStream,
  readModelContextBudget,
  readModelRuntimeLimits,
  readPersonalitySnapshot,
  readPurposeProfiles,
  readTaskInteraction,
  readTaskTrace,
  readOwnedTaskHistory,
  type OwnedTaskHistory,
  validatePersonalityPreferences,
  validTaskTraceId,
  validWorkflowTaskId,
  readWithdrawnApproval,
  readWorkflowFinalResult,
  readMobileDraft,
  readMobilePushDigest,
  readMobilePushRegistrationReceipt,
  readMobilePushStatus,
  readMobileVoiceAvailability,
  type MobileVoiceAvailability,
  validateMobileRecording,
  validApprovalId,
  validChatRequestId,
  validPushRegistrationId,
  type AccessRole,
  type AiProfileCatalog,
  type Approval,
  type AuditStreamRecord,
  type CanceledDevicePairingTicket,
  type ChatCancellation,
  type ChatHistoryContextStatus,
  type ChatResponse,
  type CompanionMemoryItem,
  type CompanionMemoryList,
  type CompanionMemoryUpsertRequest,
  type ControlContext,
  type ConversationList,
  type CreatedDevicePairingTicket,
  type DeviceCredentialList,
  type DeviceInfo,
  type DeviceInteractionState,
  type DeviceOnboardingSnapshot,
  type DeviceOtaReadinessSummary,
  type DevicePairingTicketList,
  type DevicePkiCertificateList,
  type DeviceSpeakerStatus,
  type DeviceVoiceHealth,
  type GovernanceMemoryLog,
  type HealthInfo,
  type MicrophoneControlReceipt,
  type MobilePushDigest,
  type MobilePushRegistrationInput,
  type MobilePushRegistrationReceipt,
  type MobilePushStatus,
  type InteractionEvent,
  type InteractionExecutionResult,
  type InteractionPresetId,
  type IssuedDeviceCredential,
  type LanguageSettings,
  type MotionAction,
  type MotionCommandResponse,
  type OperationsReadinessReport,
  type OperatorIdentityInfo,
  type OtaOperatorState,
  type OwnedApproval,
  type OwnedApprovals,
  type PersonalityPreferences,
  type PersonalitySnapshot,
  type RevokedDeviceCredential,
  type SavedConversation,
  type SavedTranscript,
  type SecurityGovernanceLog,
  type SecurityPostureSummary,
  type SentinelNoticeFeed,
  type ServerNoticeReceipts,
  type StoreCoverageSummary,
  type TaskInteraction,
  type TaskTrace,
  type TimelineSource,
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
} from '@coco/protocol';
import type { InMemoryAuthStore } from './authStore';
import { validateBackendUrl, type BackendConfig } from './config';
import { ApiError } from './errors';
import type { ChatRequestOptions, CoCoClient } from './interfaces';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const nonNegativeNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;

const validConversationId = (id: unknown): id is string =>
  typeof id === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(id);

const pathPart = (value: string): string => encodeURIComponent(value);

function readConversations(value: unknown): ConversationList {
  if (
    !isRecord(value) ||
    typeof value.enabled !== 'boolean' ||
    !Array.isArray(value.conversations) ||
    value.conversations.length > 256 ||
    (!value.enabled && value.conversations.length > 0)
  ) {
    throw new ApiError(502, 'Invalid conversation history response');
  }
  const conversations = value.conversations.map((row: unknown) => {
    if (
      !isRecord(row) ||
      !validConversationId(row.conversation_id) ||
      typeof row.title !== 'string' ||
      Array.from(row.title).length > 80 ||
      nonNegativeNumber(row.created_at) === null ||
      nonNegativeNumber(row.updated_at) === null ||
      !Number.isSafeInteger(row.pairs) ||
      Number(row.pairs) < 0 ||
      Number(row.pairs) > 32
    ) {
      throw new ApiError(502, 'Invalid conversation history response');
    }
    return row as unknown as SavedConversation;
  });
  if (new Set(conversations.map((row) => row.conversation_id)).size !== conversations.length) {
    throw new ApiError(502, 'Invalid conversation history response');
  }
  return { enabled: value.enabled, conversations };
}

function readTranscript(value: unknown, id: string): SavedTranscript {
  if (
    !isRecord(value) ||
    value.conversation_id !== id ||
    !Array.isArray(value.messages) ||
    value.messages.length > 64 ||
    value.messages.length % 2 !== 0
  ) {
    throw new ApiError(502, 'Invalid conversation transcript response');
  }
  const hasFormat = Object.prototype.hasOwnProperty.call(value, 'history_format');
  const hasContextStatus = Object.prototype.hasOwnProperty.call(value, 'context_status');
  const format = value.history_format;
  const contextStatus = value.context_status;
  if (
    hasFormat !== hasContextStatus ||
    (hasFormat &&
      ((format !== 1 && format !== 2) ||
        !['READY', 'LEGACY_UNKNOWN', 'UNRESOLVED_TURN', 'CONTEXT_TOO_LARGE'].includes(
          String(contextStatus),
        )))
  ) {
    throw new ApiError(502, 'Invalid conversation transcript response');
  }

  const messages = value.messages.map((row: unknown, index: number) => {
    const role: 'user' | 'assistant' = index % 2 ? 'assistant' : 'user';
    const limit = format === 2 ? (role === 'user' ? 8_000 : 131_072) : 2_000;
    if (
      !isRecord(row) ||
      row.role !== role ||
      typeof row.content !== 'string' ||
      Array.from(row.content).length > limit
    ) {
      throw new ApiError(502, 'Invalid conversation transcript response');
    }
    return { role, content: row.content };
  });

  return {
    conversation_id: id,
    messages,
    ...(hasFormat
      ? {
          history_format: format as 1 | 2,
          context_status: contextStatus as ChatHistoryContextStatus,
        }
      : {}),
  };
}

async function parseJsonOrThrow<T>(resp: Response): Promise<T> {
  if (!resp.ok) {
    let body: unknown = null;
    let text = '';
    try {
      text = await resp.text();
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    const envelope = isRecord(body) ? body : undefined;
    const detail = isRecord(envelope?.detail) ? envelope.detail : undefined;
    const errorCode =
      (typeof envelope?.code === 'string' && envelope.code) ||
      (typeof detail?.error_code === 'string' && detail.error_code) ||
      (typeof detail?.error === 'string' && detail.error) ||
      undefined;
    if (resp.status === 409 && !errorCode) {
      throw new ApiError(
        409,
        'busy 409: device has an in-flight command — wait or press STOP',
        'busy',
        body,
      );
    }
    const message =
      (detail && typeof detail.message === 'string' && detail.message) ||
      `${resp.status}${text ? ` ${text.slice(0, 500)}` : ''}`;
    throw new ApiError(resp.status, message, errorCode, body);
  }
  return (await resp.json()) as T;
}

export interface HttpCoCoClientOptions {
  config: BackendConfig;
  auth: InMemoryAuthStore;
  fetchImpl?: typeof fetch;
}

/**
 * Production HTTP client aligned with CoCo OS backend REST endpoints.
 *
 * Security & safety guarantees:
 * - Never sends credentials via URL query strings or cookies (`credentials: 'omit'`).
 * - Enforces role-scoped in-memory Bearer tokens (`console` / `approver`).
 * - Never bypasses backend policy or fabricates command success.
 * - `emergencyStop` calls `POST /api/devices/{id}/motion/stop` without
 *   `X-CoCo-Control-*` preconditions, matching backend STOP semantics.
 */
export class HttpCoCoClient implements CoCoClient {
  readonly mode = 'live' as const;
  private readonly httpBaseUrl: string;
  private readonly auth: InMemoryAuthStore;
  private readonly fetchImpl: typeof fetch;

  constructor(options: HttpCoCoClientOptions) {
    const validated = validateBackendUrl(options.config.baseUrl, {
      allowInsecureLocalHttp: options.config.allowInsecureLocalHttp,
    });
    this.httpBaseUrl = validated.httpBaseUrl;
    this.auth = options.auth;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  private url(path: string): string {
    return `${this.httpBaseUrl}${path}`;
  }

  private async publicFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await this.fetchImpl(this.url(path), {
      ...init,
      credentials: 'omit',
      cache: 'no-store',
    });
    return parseJsonOrThrow<T>(response);
  }

  private async authFetch<T>(
    role: AccessRole,
    path: string,
    init: RequestInit = {},
    readResponse?: (response: Response) => Promise<T>,
  ): Promise<T> {
    const token = this.auth.getToken(role);
    if (!token) {
      throw new Error(`${role} access token is not set`);
    }
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    const response = await this.fetchImpl(this.url(path), {
      ...init,
      headers,
      credentials: 'omit',
      cache: 'no-store',
    });
    return readResponse ? readResponse(response) : parseJsonOrThrow<T>(response);
  }

  health(signal?: AbortSignal): Promise<HealthInfo> {
    return this.publicFetch<HealthInfo>('/health', { signal });
  }

  chat(
    text: string,
    deviceId?: string,
    conversationId?: string,
    options: ChatRequestOptions = {},
  ): Promise<ChatResponse> {
    if (options.requestId !== undefined && !validChatRequestId(options.requestId)) {
      return Promise.reject(new Error('Invalid chat request identity'));
    }
    const revision = this.auth.getRevision('console');
    return this.authFetch<ChatResponse>('console', '/api/chat', {
      method: 'POST',
      signal: options.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        device_id: deviceId ?? null,
        ...(options.requestId ? { request_id: options.requestId } : {}),
        ...(options.modelProfileId ? { model_profile_id: options.modelProfileId } : {}),
        ...(options.modelPurpose ? { model_purpose: options.modelPurpose } : {}),
        ...(options.maxModelCalls !== undefined ? { max_model_calls: options.maxModelCalls } : {}),
        ...(conversationId ? { conversation_id: conversationId, remember: true } : {}),
      }),
    }).then(response => {
      if (options.signal?.aborted || revision !== this.auth.getRevision('console')) throw new Error('Chat request scope changed');
      return { ...response, ai_usage: readAiTurnUsage(response.ai_usage) };
    });
  }

  streamChat(
    text: string,
    deviceId: string | undefined,
    conversationId: string | undefined,
    onEvent: (event: InteractionEvent) => void,
    options: ChatRequestOptions = {},
  ): Promise<ChatResponse> {
    if (!options.requestId || !validChatRequestId(options.requestId)) {
      return Promise.reject(new Error('Streaming chat requires a valid 32-hex request identity'));
    }
    const streamConvId = conversationId ?? 'default';
    if (!validConversationId(streamConvId)) {
      return Promise.reject(new Error('Invalid conversation identity'));
    }
    const requestId = options.requestId;
    const revision = this.auth.getRevision('console');
    return this.authFetch<ChatResponse>(
      'console',
      '/api/chat',
      {
        method: 'POST',
        signal: options.signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({
          text,
          device_id: deviceId ?? null,
          request_id: requestId,
          conversation_id: streamConvId,
          remember: Boolean(conversationId),
          ...(options.modelProfileId ? { model_profile_id: options.modelProfileId } : {}),
          ...(options.modelPurpose ? { model_purpose: options.modelPurpose } : {}),
          ...(options.maxModelCalls !== undefined ? { max_model_calls: options.maxModelCalls } : {}),
        }),
      },
      async (response) => {
        if (!response.ok) {
          return parseJsonOrThrow<ChatResponse>(response);
        }
        const contentType = response.headers.get('content-type') ?? '';
        if (contentType.includes('application/json')) {
          const syncRes = await parseJsonOrThrow<ChatResponse>(response);
          if (options.signal?.aborted || revision !== this.auth.getRevision('console')) {
            throw new Error('Chat request scope changed');
          }
          return { ...syncRes, ai_usage: readAiTurnUsage(syncRes.ai_usage) };
        }
        const streamed = await readChatStream(
          response,
          requestId,
          conversationId,
          (ev) => {
            if (!options.signal?.aborted && revision === this.auth.getRevision('console')) {
              onEvent(ev);
            }
          },
          options.signal,
        );
        if (options.signal?.aborted || revision !== this.auth.getRevision('console')) {
          throw new Error('Chat request scope changed');
        }
        return { ...streamed, ai_usage: readAiTurnUsage(streamed.ai_usage) };
      },
    );
  }

  cancelChatRequest(requestId: string, signal?: AbortSignal): Promise<ChatCancellation> {
    if (!validChatRequestId(requestId)) {
      return Promise.reject(new Error('Invalid chat request identity'));
    }
    return this.authFetch<ChatCancellation>(
      'console',
      `/api/chat/requests/${pathPart(requestId)}/cancel`,
      { method: 'POST', signal },
      async (response) => {
        if (response.status !== 202) {
          void response.body?.cancel?.().catch(() => {});
          throw new ApiError(response.status, 'Chat cancellation could not be confirmed');
        }
        return readChatCancellation(response, requestId);
      },
    );
  }

  chatConversations(signal?: AbortSignal): Promise<ConversationList> {
    return this.authFetch<unknown>('console', '/api/chat/conversations', { signal }).then(
      readConversations,
    );
  }

  chatConversation(id: string, signal?: AbortSignal): Promise<SavedTranscript> {
    if (!validConversationId(id)) {
      return Promise.reject(new Error('Invalid conversation identity'));
    }
    return this.authFetch<unknown>(
      'console',
      `/api/chat/conversations/${pathPart(id)}`,
      { signal },
    ).then((value) => readTranscript(value, id));
  }

  deleteChatConversation(id: string, signal?: AbortSignal): Promise<{ deleted: true }> {
    if (!validConversationId(id)) {
      return Promise.reject(new Error('Invalid conversation identity'));
    }
    return this.authFetch<unknown>(
      'console',
      `/api/chat/conversations/${pathPart(id)}`,
      { method: 'DELETE', signal },
    ).then((value) => {
      if (!isRecord(value) || value.deleted !== true) {
        throw new ApiError(502, 'Invalid conversation deletion response');
      }
      return { deleted: true as const };
    });
  }

  devices(signal?: AbortSignal): Promise<DeviceInfo[]> {
    return this.authFetch<DeviceInfo[]>('console', '/api/devices', { signal }).then((devices) => {
      if (!Array.isArray(devices) || devices.length > 4096 || devices.some((d) => !isRecord(d))) {
        throw new ApiError(502, 'Invalid devices response');
      }
      return devices.map((device) => ({
        ...device,
        display:
          device.online && device.lease_status === 'active'
            ? readDisplayObservation(device.display)
            : null,
      }));
    });
  }

  emergencyStop(deviceId: string, signal?: AbortSignal): Promise<MotionCommandResponse> {
    if (!isValidDeviceId(deviceId)) {
      return Promise.reject(new Error('Invalid device identity'));
    }
    return this.authFetch<MotionCommandResponse>(
      'console',
      `/api/devices/${pathPart(deviceId)}/motion/stop`,
      { method: 'POST', signal },
    );
  }

  motion(
    deviceId: string,
    action: MotionAction,
    context?: ControlContext,
    signal?: AbortSignal,
  ): Promise<MotionCommandResponse> {
    if (!isValidDeviceId(deviceId)) {
      return Promise.reject(new Error('Invalid device identity'));
    }
    return this.authFetch<MotionCommandResponse>(
      'console',
      `/api/devices/${pathPart(deviceId)}/motion/${pathPart(action)}`,
      {
        method: 'POST',
        signal,
        headers: action === 'stop' ? undefined : controlContextHeaders(context),
      },
    );
  }

  face(
    deviceId: string,
    expression: 'normal' | 'happy' | 'sleep' | 'error',
    context?: ControlContext,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    if (!isValidDeviceId(deviceId)) {
      return Promise.reject(new Error('Invalid device identity'));
    }
    return this.authFetch<Record<string, unknown>>(
      'console',
      `/api/devices/${pathPart(deviceId)}/face/${pathPart(expression)}`,
      {
        method: 'POST',
        signal,
        headers: controlContextHeaders(context),
      },
    );
  }

  beep(
    deviceId: string,
    context?: ControlContext,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    if (!isValidDeviceId(deviceId)) {
      return Promise.reject(new Error('Invalid device identity'));
    }
    return this.authFetch<Record<string, unknown>>(
      'console',
      `/api/devices/${pathPart(deviceId)}/beep`,
      {
        method: 'POST',
        signal,
        headers: controlContextHeaders(context),
      },
    );
  }

  deviceSpeakerStatus(deviceId: string, signal?: AbortSignal): Promise<DeviceSpeakerStatus> {
    if (!isValidDeviceId(deviceId)) {
      return Promise.reject(new Error('Invalid device identity'));
    }
    return this.authFetch<DeviceSpeakerStatus>(
      'console',
      `/api/devices/${pathPart(deviceId)}/speaker`,
      { signal },
      (res) => readDeviceSpeakerStatus(res, deviceId),
    );
  }

  setDeviceSpeakerVolume(
    deviceId: string,
    level: number,
    context?: ControlContext,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    if (!isValidDeviceId(deviceId)) {
      return Promise.reject(new Error('Invalid device identity'));
    }
    if (!Number.isInteger(level) || level < 0 || level > 100) {
      return Promise.reject(new Error('Speaker volume level must be an integer 0..100'));
    }
    return this.authFetch<Record<string, unknown>>(
      'console',
      `/api/devices/${pathPart(deviceId)}/speaker/volume`,
      {
        method: 'POST',
        signal,
        headers: {
          ...controlContextHeaders(context),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ level }),
      },
    );
  }

  deviceOnboarding(deviceId: string, signal?: AbortSignal): Promise<DeviceOnboardingSnapshot> {
    if (!isValidDeviceId(deviceId)) {
      return Promise.reject(new Error('Invalid device identity'));
    }
    return this.authFetch<DeviceOnboardingSnapshot>(
      'console',
      `/api/devices/${pathPart(deviceId)}/onboarding`,
      { signal },
      (res) => readDeviceOnboarding(res, deviceId),
    );
  }

  pairingTickets(signal?: AbortSignal): Promise<DevicePairingTicketList> {
    return this.authFetch<DevicePairingTicketList>('console', '/api/device-pairing/tickets', {
      signal,
    });
  }

  createPairingTicket(deviceId: string, signal?: AbortSignal): Promise<CreatedDevicePairingTicket> {
    if (!isValidDeviceId(deviceId)) {
      return Promise.reject(new Error('Invalid device identity'));
    }
    return this.authFetch<CreatedDevicePairingTicket>(
      'console',
      `/api/device-pairing/tickets/${pathPart(deviceId)}`,
      { method: 'POST', signal },
    );
  }

  cancelPairingTicket(ticketId: string, signal?: AbortSignal): Promise<CanceledDevicePairingTicket> {
    return this.authFetch<CanceledDevicePairingTicket>(
      'console',
      `/api/device-pairing/tickets/${pathPart(ticketId)}`,
      { method: 'DELETE', signal },
    );
  }

  deviceCredentials(signal?: AbortSignal): Promise<DeviceCredentialList> {
    return this.authFetch<DeviceCredentialList>('console', '/api/devices/credentials', { signal });
  }

  rotateDeviceCredential(deviceId: string, signal?: AbortSignal): Promise<IssuedDeviceCredential> {
    if (!isValidDeviceId(deviceId)) {
      return Promise.reject(new Error('Invalid device identity'));
    }
    return this.authFetch<IssuedDeviceCredential>(
      'console',
      `/api/devices/${pathPart(deviceId)}/credential/rotate`,
      { method: 'POST', signal },
    );
  }

  revokeDeviceCredential(deviceId: string, signal?: AbortSignal): Promise<RevokedDeviceCredential> {
    if (!isValidDeviceId(deviceId)) {
      return Promise.reject(new Error('Invalid device identity'));
    }
    return this.authFetch<RevokedDeviceCredential>(
      'console',
      `/api/devices/${pathPart(deviceId)}/credential`,
      { method: 'DELETE', signal },
    );
  }

  ownedApprovals(signal?: AbortSignal): Promise<OwnedApprovals> {
    return this.authFetch<OwnedApprovals>(
      'console',
      '/api/approvals/mine',
      { signal },
      async (response) => {
        if (!response.ok) {
          void response.body?.cancel?.().catch(() => {});
          throw new ApiError(response.status, 'Owned approval state unavailable');
        }
        return readOwnedApprovals(response);
      },
    );
  }

  withdrawApproval(id: string, signal?: AbortSignal): Promise<OwnedApproval> {
    if (!validApprovalId(id)) {
      return Promise.reject(new Error('Invalid approval identity'));
    }
    return this.authFetch<OwnedApproval>(
      'console',
      `/api/approvals/${pathPart(id)}/withdraw`,
      { method: 'POST', signal },
      async (response) => {
        if (response.status !== 200) {
          void response.body?.cancel?.().catch(() => {});
          throw new ApiError(response.status, 'Withdrawal result not confirmed');
        }
        return readWithdrawnApproval(response, id);
      },
    );
  }

  approvals(signal?: AbortSignal): Promise<Approval[]> {
    return this.authFetch<Approval[]>('approver', '/api/approvals', { signal }, async (response) => {
      if (!response.ok) {
        void response.body?.cancel?.().catch(() => {});
        throw new ApiError(response.status, 'Approvals unavailable');
      }
      return readApprovals(response);
    });
  }

  approve(id: string, signal?: AbortSignal): Promise<Approval> {
    if (!validApprovalId(id)) {
      return Promise.reject(new Error('Invalid approval identity'));
    }
    return this.authFetch<Approval>(
      'approver',
      `/api/approvals/${pathPart(id)}/approve`,
      { method: 'POST', signal },
      async (response) => {
        if (!response.ok) {
          void response.body?.cancel?.().catch(() => {});
          throw new ApiError(response.status, 'Approval result not confirmed');
        }
        return readApprovalDecision(response, id, 'approve');
      },
    );
  }

  reject(id: string, signal?: AbortSignal): Promise<Approval> {
    if (!validApprovalId(id)) {
      return Promise.reject(new Error('Invalid approval identity'));
    }
    return this.authFetch<Approval>(
      'approver',
      `/api/approvals/${pathPart(id)}/reject`,
      { method: 'POST', signal },
      async (response) => {
        if (!response.ok) {
          void response.body?.cancel?.().catch(() => {});
          throw new ApiError(response.status, 'Rejection result not confirmed');
        }
        return readApprovalDecision(response, id, 'reject');
      },
    );
  }

  getLanguage(signal?: AbortSignal): Promise<LanguageSettings> {
    return this.publicFetch<LanguageSettings>('/api/settings/language', { signal });
  }

  setLanguage(language: string, signal?: AbortSignal): Promise<LanguageSettings> {
    return this.authFetch<LanguageSettings>('console', '/api/settings/language', {
      method: 'PUT',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language }),
    });
  }

  getVoiceRuntime(signal?: AbortSignal): Promise<VoiceRuntimeStatus> {
    return this.publicFetch<VoiceRuntimeStatus>('/api/voice/runtime', { signal });
  }

  private normalizeProfileCatalog(raw: Record<string, unknown>): AiProfileCatalog {
    const profiles = Array.isArray(raw.profiles)
      ? raw.profiles
          .filter((p): p is Record<string, unknown> => isRecord(p) && typeof p.id === 'string')
          .map((p) => ({
            id: String(p.id),
            label: typeof p.label === 'string' ? p.label : String(p.id),
            model: typeof p.model === 'string' ? p.model : 'unknown',
            configured: Boolean(p.configured),
            ...(typeof p.active === 'boolean' ? { active: p.active } : {}),
            ...(typeof p.breaker_state === 'string' ? { breaker_state: p.breaker_state } : {}),
            context_budget: readModelContextBudget(p.context_budget),
          }))
      : [];
    return {
      active_profile_id: typeof raw.active_profile_id === 'string' ? raw.active_profile_id : null,
      fallback_order: Array.isArray(raw.fallback_order)
        ? raw.fallback_order.filter((x): x is string => typeof x === 'string')
        : [],
      profiles,
      purpose_profiles: readPurposeProfiles(raw.purpose_profiles),
      runtime_limits: readModelRuntimeLimits(raw.runtime_limits),
    };
  }

  aiProfiles(signal?: AbortSignal): Promise<AiProfileCatalog> {
    return this.authFetch<Record<string, unknown>>('console', '/api/ai/profiles', { signal }).then(
      (raw) => this.normalizeProfileCatalog(raw),
    );
  }

  selectAiProfile(profileId: string, signal?: AbortSignal): Promise<AiProfileCatalog> {
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(profileId)) {
      return Promise.reject(new Error('Invalid model profile identity'));
    }
    return this.authFetch<Record<string, unknown>>('console', '/api/ai/profiles/active', {
      method: 'PUT',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile_id: profileId }),
    }).then((raw) => this.normalizeProfileCatalog(raw));
  }

  memories(
    params: { category?: string; query?: string; limit?: number } = {},
    signal?: AbortSignal,
  ): Promise<CompanionMemoryList> {
    const qs = new URLSearchParams();
    if (params.category) qs.set('category', params.category);
    if (params.query) qs.set('q', params.query);
    if (params.limit !== undefined) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.authFetch<CompanionMemoryList>('console', `/api/memory${suffix}`, { signal });
  }

  upsertMemory(
    req: CompanionMemoryUpsertRequest,
    signal?: AbortSignal,
  ): Promise<{ item: CompanionMemoryItem; created?: boolean }> {
    return this.authFetch<{ item: CompanionMemoryItem; created?: boolean }>(
      'console',
      '/api/memory/items',
      {
        method: 'PUT',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: req.key,
          category: req.category,
          summary: req.summary,
          pinned: req.pinned ?? false,
        }),
      },
    );
  }

  deleteMemory(
    memoryId: string,
    signal?: AbortSignal,
  ): Promise<{ deleted: true; memory_id: string; key: string }> {
    if (!/^[A-Za-z0-9._-]{12,40}$/.test(memoryId)) {
      return Promise.reject(new Error('Invalid memory item identity'));
    }
    return this.authFetch<{ deleted: true; memory_id: string; key: string }>(
      'console',
      `/api/memory/items/${pathPart(memoryId)}`,
      { method: 'DELETE', signal },
    );
  }

  personality(signal?: AbortSignal): Promise<PersonalitySnapshot> {
    const revision = this.auth.getRevision('console');
    return this.authFetch('console', '/api/memory/personality', { signal }, async (response) => {
      if (!response.ok) {
        return parseJsonOrThrow<PersonalitySnapshot>(response);
      }
      const value = await readExactJson(response, 8192);
      if (signal?.aborted || revision !== this.auth.getRevision('console')) {
        throw new Error('Personality scope changed');
      }
      return readPersonalitySnapshot(value);
    });
  }

  savePersonality(
    preferences: PersonalityPreferences,
    retentionDays = 30,
    signal?: AbortSignal,
  ): Promise<PersonalitySnapshot> {
    let checked: PersonalityPreferences;
    try {
      checked = validatePersonalityPreferences(preferences);
    } catch (err) {
      return Promise.reject(err);
    }
    if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 365) {
      return Promise.reject(new Error('Invalid personality retention window'));
    }
    const revision = this.auth.getRevision('console');
    return this.authFetch(
      'console',
      '/api/memory/personality',
      {
        method: 'PUT',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preferences: checked, retention_days: retentionDays }),
      },
      async (response) => {
        if (!response.ok) {
          return parseJsonOrThrow<PersonalitySnapshot>(response);
        }
        const value = await readExactJson(response, 8192);
        if (signal?.aborted || revision !== this.auth.getRevision('console')) {
          throw new Error('Personality scope changed');
        }
        return readPersonalitySnapshot(value);
      },
    );
  }

  taskInteraction(taskId: string, signal?: AbortSignal): Promise<TaskInteraction> {
    if (!validWorkflowTaskId(taskId)) {
      return Promise.reject(new Error('Invalid task identity'));
    }
    const revision = this.auth.getRevision('console');
    return this.authFetch(
      'console',
      `/api/operations/tasks/${pathPart(taskId)}/interaction`,
      { signal },
      async (response) => {
        if (!response.ok) {
          return parseJsonOrThrow<TaskInteraction>(response);
        }
        const value = await readExactJson(response, 131072);
        if (signal?.aborted || revision !== this.auth.getRevision('console')) {
          throw new Error('Task interaction scope changed');
        }
        return readTaskInteraction(value, taskId);
      },
    );
  }

  withdrawTaskApprovals(taskId: string, signal?: AbortSignal): Promise<TaskInteraction> {
    if (!validWorkflowTaskId(taskId)) {
      return Promise.reject(new Error('Invalid task identity'));
    }
    const revision = this.auth.getRevision('console');
    return this.authFetch(
      'console',
      `/api/operations/tasks/${pathPart(taskId)}/interaction/withdraw`,
      { method: 'POST', signal },
      async (response) => {
        if (!response.ok) {
          return parseJsonOrThrow<TaskInteraction>(response);
        }
        const value = await readExactJson(response, 131072);
        if (signal?.aborted || revision !== this.auth.getRevision('console')) {
          throw new Error('Task interaction scope changed');
        }
        return readTaskInteraction(value, taskId);
      },
    );
  }

  recentWorkflows(signal?: AbortSignal): Promise<WorkflowRecentList> {
    return this.workflowRequest('/api/workflows', { signal }, readRecentWorkflows);
  }

  ownedTaskHistory(signal?: AbortSignal): Promise<OwnedTaskHistory> {
    const revision = this.auth.getRevision('console');
    return this.authFetch('console', '/api/operations/tasks?mine=true&limit=20', { signal }, async response => {
      if (!response.ok) {
        void response.body?.cancel?.().catch(() => {});
        throw new ApiError(response.status, 'Task history unavailable', 'TASK_HISTORY_UNAVAILABLE');
      }
      const value = await readExactJson(response, 131072);
      if (signal?.aborted || revision !== this.auth.getRevision('console')) throw new Error('Task history scope changed');
      return readOwnedTaskHistory(value);
    });
  }

  private workflowRequest<T>(path: string, init: RequestInit, decode: (value: unknown) => T): Promise<T> {
    const revision = this.auth.getRevision('console');
    return this.authFetch('console', path, init, async response => {
      if (!response.ok) {
        void response.body?.cancel?.().catch(() => {});
        throw new ApiError(response.status, 'Workflow request unavailable', 'WORKFLOW_UNAVAILABLE');
      }
      const value = await readExactJson(response, 32768);
      if (init.signal?.aborted || revision !== this.auth.getRevision('console')) {
        throw new Error('Workflow request scope changed');
      }
      return decode(value);
    });
  }

  workflowResult(taskId: string, signal?: AbortSignal): Promise<WorkflowFinalResult> {
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(taskId)) {
      return Promise.reject(new Error('Invalid workflow task identity'));
    }
    return this.authFetch<unknown>('console', `/api/workflows/${pathPart(taskId)}/result`, {
      signal,
    }).then((raw) => readWorkflowFinalResult(raw, taskId));
  }

  getWorkflow(taskId: string, signal?: AbortSignal): Promise<WorkflowSnapshot> {
    if (!validWorkflowTaskId(taskId)) {
      return Promise.reject(new Error('Invalid workflow task identity'));
    }
    return this.workflowRequest(`/api/workflows/${pathPart(taskId)}`, { signal }, value => readWorkflowSnapshot(value, taskId));
  }

  getWorkflowByRequest(requestId: string, signal?: AbortSignal): Promise<WorkflowSnapshot> {
    if (!validChatRequestId(requestId)) return Promise.reject(new Error('Invalid workflow request identity'));
    return this.workflowRequest(`/api/workflows/requests/${requestId}`, { signal }, value => {
      const receipt = readWorkflowLaunch(value, requestId);
      if (receipt.state !== 'RETAINED') throw new Error('Workflow lookup was not confirmed');
      return receipt.workflow;
    });
  }

  launchWorkflow(req: WorkflowLaunchRequest, signal?: AbortSignal): Promise<WorkflowLaunchReceipt> {
    if (!validChatRequestId(req.request_id)) {
      return Promise.reject(new Error('Invalid workflow request identity'));
    }
    return this.workflowRequest('/api/workflows', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    }, value => readWorkflowLaunch(value, req.request_id));
  }

  continueWorkflow(
    taskId: string,
    req: WorkflowContinueRequest,
    signal?: AbortSignal,
  ): Promise<WorkflowLaunchReceipt> {
    if (!validWorkflowTaskId(taskId) || !validChatRequestId(req.request_id)) {
      return Promise.reject(new Error('Invalid workflow continuation identity'));
    }
    return this.workflowRequest(
      `/api/workflows/${pathPart(taskId)}/continue`,
      {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req),
      }, value => readWorkflowLaunch(value, req.request_id),
    );
  }

  cancelWorkflow(taskId: string, signal?: AbortSignal): Promise<WorkflowSnapshot> {
    if (!validWorkflowTaskId(taskId)) {
      return Promise.reject(new Error('Invalid workflow task identity'));
    }
    return this.workflowRequest(
      `/api/workflows/${pathPart(taskId)}/cancel`,
      { method: 'POST', signal }, value => readWorkflowCancellation(value, taskId),
    );
  }

  taskTrace(taskId: string, signal?: AbortSignal): Promise<TaskTrace> {
    if (!validTaskTraceId(taskId)) return Promise.reject(new Error('Invalid task identity'));
    const revision = this.auth.getRevision('audit');
    return this.authFetch('audit', `/api/tools/task-trace/${pathPart(taskId)}`, { signal }, async response => {
      if (!response.ok) {
        void response.body?.cancel?.().catch(() => {});
        throw new ApiError(response.status, 'Task tool records unavailable');
      }
      const value = await readExactJson(response, 128 * 1024);
      if (signal?.aborted || revision !== this.auth.getRevision('audit')) throw new Error('Task trace scope changed');
      return readTaskTrace(value, taskId);
    });
  }

  transcribePcm16Draft(
    pcm16Mono16k: Uint8Array,
    signal?: AbortSignal,
  ): Promise<VoiceDraftTranscription> {
    if (pcm16Mono16k.byteLength < 3200 || pcm16Mono16k.byteLength % 2 !== 0) {
      return Promise.reject(new Error('PCM16 draft must be >= 3200 even bytes at 16 kHz mono'));
    }
    return this.authFetch<VoiceDraftTranscription>('console', '/api/voice/transcribe', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'audio/pcm;rate=16000;channels=1' },
      body: pcm16Mono16k as unknown as BodyInit,
    });
  }

  private mobileVoiceRequest<T>(init: RequestInit, decode: (value: unknown) => T): Promise<T> {
    const revision = this.auth.getRevision('console');
    return this.authFetch('console', '/api/voice/transcribe/mobile', init, async response => {
      if (!response.ok) {
        let code: string | undefined;
        try {
          const value = await readExactJson(response, 4096) as { detail?: { error_code?: unknown } };
          const candidate = value?.detail?.error_code;
          if (typeof candidate === 'string' && /^ASR_[A-Z_]{1,48}$/.test(candidate)) code = candidate;
        } catch { /* Fixed operator-safe error below. */ }
        throw new ApiError(response.status, 'Voice draft unavailable', code);
      }
      const value = await readExactJson(response, 32768);
      if (init.signal?.aborted || revision !== this.auth.getRevision('console')) throw new Error('Voice draft scope changed');
      return decode(value);
    });
  }

  mobileVoiceAvailability(signal?: AbortSignal): Promise<MobileVoiceAvailability> {
    return this.mobileVoiceRequest({ signal }, readMobileVoiceAvailability);
  }

  transcribeMobileDraft(m4a: Uint8Array, signal?: AbortSignal): Promise<VoiceDraftTranscription> {
    validateMobileRecording(m4a);
    return this.mobileVoiceRequest({ method: 'POST', signal, headers: { 'Content-Type': 'audio/mp4' },
      body: m4a as unknown as BodyInit }, readMobileDraft);
  }

  fetchReplySpeechWav(
    text: string,
    language?: 'zh-CN' | 'en-US',
    signal?: AbortSignal,
  ): Promise<VoiceSpeechWavResult> {
    if (!text.trim() || Array.from(text).length > 2000) return Promise.reject(new Error('Invalid speech text'));
    const revision = this.auth.getRevision('console');
    return this.authFetch<VoiceSpeechWavResult>(
      'console',
      '/api/voice/speech',
      {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          ...(language ? { language } : {}),
        }),
      },
      async (response) => {
        if (!response.ok) {
          void response.body?.cancel?.().catch(() => {});
          throw new ApiError(response.status, 'Reply speech unavailable');
        }
        const audio = await readReplyWav(response);
        if (signal?.aborted || revision !== this.auth.getRevision('console')) throw new Error('Reply speech scope changed');
        return audio;
      },
    );
  }

  deviceInteractionState(
    deviceId: string,
    signal?: AbortSignal,
  ): Promise<DeviceInteractionState> {
    if (!isValidDeviceId(deviceId)) {
      return Promise.reject(new Error('Invalid device identity'));
    }
    return this.authFetch<DeviceInteractionState>(
      'console',
      `/api/devices/${pathPart(deviceId)}/interaction-state`,
      { signal },
    );
  }

  runInteractionPreset(
    deviceId: string,
    presetId: InteractionPresetId,
    context: ControlContext,
    options: { allowDegradedFaceOnly?: boolean; includeBeep?: boolean } = {},
    signal?: AbortSignal,
  ): Promise<InteractionExecutionResult> {
    if (!isValidDeviceId(deviceId)) {
      return Promise.reject(new Error('Invalid device identity'));
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(controlContextHeaders(context) ?? {}),
    };
    return this.authFetch<InteractionExecutionResult>(
      'console',
      `/api/devices/${pathPart(deviceId)}/behavior/${pathPart(presetId)}`,
      {
        method: 'POST',
        signal,
        headers,
        body: JSON.stringify({
          allow_degraded_face_only: options.allowDegradedFaceOnly ?? true,
          ...(options.includeBeep !== undefined ? { include_beep: options.includeBeep } : {}),
        }),
      },
    );
  }

  deviceTimeline(
    params: {
      deviceId?: string | null;
      source?: TimelineSource;
      unacknowledgedOnly?: boolean;
      limit?: number;
    } = {},
    signal?: AbortSignal,
  ): Promise<UnifiedTimelineResponse> {
    const qs = new URLSearchParams();
    if (params.deviceId) qs.set('device_id', params.deviceId);
    if (params.source) qs.set('source', params.source);
    if (params.unacknowledgedOnly) qs.set('unacknowledged_only', 'true');
    if (params.limit !== undefined) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.authFetch<UnifiedTimelineResponse>('console', `/api/device-timeline${suffix}`, {
      signal,
    });
  }

  acknowledgeTimeline(
    notificationIds: string[],
    note = '',
    signal?: AbortSignal,
  ): Promise<{
    schema_version: 1;
    ack_persistence: 'sqlite' | 'bounded_memory';
    acknowledged_count: number;
    acknowledgment_grants_authority: false;
  }> {
    return this.authFetch('console', '/api/device-timeline/acknowledge', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notification_ids: notificationIds, note }),
    });
  }

  deviceOtaReadiness(
    deviceId: string,
    channel: 'stable' | 'candidate' | 'maintenance' = 'stable',
    signal?: AbortSignal,
  ): Promise<DeviceOtaReadinessSummary> {
    if (!isValidDeviceId(deviceId)) {
      return Promise.reject(new Error('Invalid device identity'));
    }
    return this.authFetch<DeviceOtaReadinessSummary>(
      'console',
      `/api/ota/devices/${pathPart(deviceId)}/readiness?channel=${pathPart(channel)}`,
      { signal },
    );
  }

  devicePkiCertificates(
    deviceId?: string,
    signal?: AbortSignal,
  ): Promise<DevicePkiCertificateList> {
    const suffix = deviceId ? `?device_id=${pathPart(deviceId)}` : '';
    return this.authFetch<DevicePkiCertificateList>(
      'console',
      `/api/device-pki/certificates${suffix}`,
      { signal },
    );
  }

  operatorIdentity(signal?: AbortSignal): Promise<OperatorIdentityInfo> {
    return this.authFetch<OperatorIdentityInfo>('console', '/api/identity', { signal });
  }

  workflowRuntime(signal?: AbortSignal): Promise<WorkflowRuntimeStatus> {
    return this.authFetch<WorkflowRuntimeStatus>('console', '/api/workflows/runtime', { signal });
  }

  queryWorkflows(
    req: WorkflowQueryRequest = {},
    signal?: AbortSignal,
  ): Promise<WorkflowQueryPage> {
    return this.authFetch<WorkflowQueryPage>('console', '/api/workflows/query', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    });
  }

  openVoiceDraftSession(signal?: AbortSignal): Promise<VoiceDraftSessionInfo> {
    return this.authFetch<VoiceDraftSessionInfo>(
      'console',
      '/api/voice/transcribe/sessions',
      { method: 'POST', signal },
    );
  }

  pushVoiceDraftChunk(
    sessionId: string,
    pcm16Chunk: Uint8Array,
    signal?: AbortSignal,
  ): Promise<VoicePartialDraftChunk> {
    if (!/^asrd-[0-9a-f]{32}$/.test(sessionId)) {
      return Promise.reject(new Error('Invalid voice draft session identity'));
    }
    if (pcm16Chunk.byteLength < 640 || pcm16Chunk.byteLength % 2 !== 0) {
      return Promise.reject(new Error('PCM16 chunk must be >= 640 even bytes'));
    }
    return this.authFetch<VoicePartialDraftChunk>(
      'console',
      `/api/voice/transcribe/sessions/${pathPart(sessionId)}/chunks`,
      {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'audio/pcm;rate=16000;channels=1' },
        body: pcm16Chunk as unknown as BodyInit,
      },
    );
  }

  finalizeVoiceDraftSession(
    sessionId: string,
    signal?: AbortSignal,
  ): Promise<VoiceDraftTranscription> {
    if (!/^asrd-[0-9a-f]{32}$/.test(sessionId)) {
      return Promise.reject(new Error('Invalid voice draft session identity'));
    }
    return this.authFetch<VoiceDraftTranscription>(
      'console',
      `/api/voice/transcribe/sessions/${pathPart(sessionId)}/finalize`,
      { method: 'POST', signal },
    );
  }

  cancelVoiceDraftSession(
    sessionId: string,
    signal?: AbortSignal,
  ): Promise<{ schema_version: 1; session_id: string; cancelled: boolean }> {
    if (!/^asrd-[0-9a-f]{32}$/.test(sessionId)) {
      return Promise.reject(new Error('Invalid voice draft session identity'));
    }
    return this.authFetch('console', `/api/voice/transcribe/sessions/${pathPart(sessionId)}`, {
      method: 'DELETE',
      signal,
    });
  }

  sentinelNotifications(signal?: AbortSignal): Promise<SentinelNoticeFeed> {
    const revision = this.auth.getRevision('console');
    return this.authFetch('console', '/api/sentinel/v1/notifications', { signal }, async response => {
      if (!response.ok) {
        void response.body?.cancel?.().catch(() => {});
        throw new ApiError(response.status, 'Device alerts unavailable');
      }
      const data = await readExactJson(response, 512 * 1024);
      if (signal?.aborted || revision !== this.auth.getRevision('console')) throw new Error('Device alert scope changed');
      return readSentinelNotices(data);
    });
  }

  sentinelNoticeReceipts(signal?: AbortSignal): Promise<ServerNoticeReceipts> {
    return this.authFetch<ServerNoticeReceipts>(
      'console',
      '/api/sentinel/v1/notifications/receipts',
      { signal },
    );
  }

  saveSentinelNoticeReceipts(
    keys: string[],
    signal?: AbortSignal,
  ): Promise<ServerNoticeReceipts> {
    return this.authFetch<ServerNoticeReceipts>(
      'console',
      '/api/sentinel/v1/notifications/receipts',
      {
        method: 'PUT',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keys }),
      },
    );
  }

  clearSentinelNoticeReceipts(
    signal?: AbortSignal,
  ): Promise<{ schema_version: 1; owner: string; persistence: string; cleared: true }> {
    return this.authFetch('console', '/api/sentinel/v1/notifications/receipts', {
      method: 'DELETE',
      signal,
    });
  }

  securityPosture(signal?: AbortSignal): Promise<SecurityPostureSummary> {
    return this.authFetch<SecurityPostureSummary>(
      'console',
      '/api/operations/security-posture',
      { signal },
    );
  }

  operationsBackupCoverage(signal?: AbortSignal): Promise<StoreCoverageSummary> {
    return this.authFetch<StoreCoverageSummary>(
      'console',
      '/api/operations/backup-coverage',
      { signal },
    );
  }

  operationsReadinessReport(signal?: AbortSignal): Promise<OperationsReadinessReport> {
    return this.authFetch<OperationsReadinessReport>(
      'console',
      '/api/operations/readiness-report',
      { signal },
    ).then((doc) => {
      if (
        !isRecord(doc) ||
        doc.schema_version !== 1 ||
        !isRecord(doc.boundaries) ||
        doc.boundaries.secrets_included !== false ||
        doc.boundaries.paths_included !== false ||
        doc.boundaries.hardware_safety_confirmed !== false ||
        doc.boundaries.acoustic_full_duplex_verified !== false
      ) {
        throw new ApiError(502, 'Invalid readiness report response');
      }
      return doc as unknown as OperationsReadinessReport;
    });
  }

  deviceVoiceHealth(deviceId: string, signal?: AbortSignal): Promise<DeviceVoiceHealth> {
    if (!isValidDeviceId(deviceId)) {
      return Promise.reject(new Error('Invalid device identity'));
    }
    return this.authFetch<unknown>('console', `/api/devices/${pathPart(deviceId)}/voice`, {
      signal,
    }).then((raw) => {
      if (
        !isRecord(raw) ||
        raw.device_id !== deviceId ||
        typeof raw.online !== 'boolean' ||
        (!isRecord(raw.voice) && !isRecord(raw.device))
      ) {
        throw new ApiError(502, 'Invalid device voice health response');
      }
      const voiceSource = isRecord(raw.voice) ? raw.voice : (raw.device as Record<string, unknown>);
      const parsedAec = readAecFrontendReport(voiceSource.aec_frontend) ?? {
        freshness: 'UNKNOWN' as const,
        report_age_ms: null,
        max_report_age_ms: null,
        observation: null,
        scope: 'SOFTWARE_SAMPLE' as const,
        transit_age_known: false as const,
      };
      const parseServerTurn = (t: unknown) => {
        if (!isRecord(t)) return null;
        const turnId =
          typeof t.turn_id === 'string'
            ? t.turn_id
            : typeof t.trace_id === 'string'
              ? t.trace_id
              : typeof t.request_id === 'string'
                ? t.request_id
                : null;
        if (!turnId) return null;
        const approvalIds = Array.isArray(t.approval_ids)
          ? t.approval_ids.filter((id): id is string => typeof id === 'string' && validWorkflowTaskId(id))
          : undefined;
        return {
          turn_id: turnId,
          transcript: typeof t.transcript === 'string' ? t.transcript : '',
          reply_text: typeof t.reply_text === 'string' ? t.reply_text : '',
          status:
            typeof t.status === 'string'
              ? t.status
              : t.active === true
                ? 'running'
                : t.ok === true
                  ? 'completed'
                  : 'failed',
          ...(typeof t.stage === 'string' ? { stage: t.stage } : {}),
          ...(typeof t.active === 'boolean' ? { active: t.active } : {}),
          ...(typeof t.bound_generation === 'number' ? { bound_generation: t.bound_generation } : {}),
          ...(typeof t.task_id === 'string' && validWorkflowTaskId(t.task_id)
            ? { task_id: t.task_id }
            : { task_id: null }),
          ...(approvalIds ? { approval_ids: approvalIds } : {}),
          ...(typeof t.pending_approval_count === 'number'
            ? { pending_approval_count: t.pending_approval_count }
            : {}),
          ...(typeof t.sentence_streaming === 'boolean'
            ? { sentence_streaming: t.sentence_streaming }
            : {}),
          ...(typeof t.first_speakable_segment_ms === 'number' || t.first_speakable_segment_ms === null
            ? { first_speakable_segment_ms: t.first_speakable_segment_ms as number | null }
            : {}),
          audio_dispatched_ms:
            typeof t.audio_dispatched_ms === 'number' ? t.audio_dispatched_ms : null,
          audio_id: typeof t.audio_id === 'string' ? t.audio_id : null,
          audio_sent: Boolean(t.audio_sent),
          ...(typeof t.tts_segments_dispatched === 'number'
            ? { tts_segments_dispatched: t.tts_segments_dispatched }
            : {}),
          ...(typeof t.tts_segments_played === 'number'
            ? { tts_segments_played: t.tts_segments_played }
            : {}),
          ...(typeof t.tts_stream_complete === 'boolean'
            ? { tts_stream_complete: t.tts_stream_complete }
            : {}),
          tool_calls: typeof t.tool_calls === 'number' ? t.tool_calls : null,
          started_at: typeof t.started_at === 'number' ? t.started_at : 0,
        };
      };
      const serverRaw = isRecord(raw.server) ? raw.server : null;
      const convRaw = isRecord(raw.conversation)
        ? raw.conversation
        : isRecord(serverRaw?.conversation)
          ? serverRaw.conversation
          : null;
      const activeTurn = parseServerTurn(serverRaw?.active_turn);
      const lastTurn = parseServerTurn(serverRaw?.last_turn);
      const turns = Array.isArray(convRaw?.turns)
        ? convRaw.turns
            .map((t) => parseServerTurn(t))
            .filter((t): t is NonNullable<ReturnType<typeof parseServerTurn>> => t !== null)
        : lastTurn
          ? [lastTurn]
          : undefined;
      const micPrivacy =
        raw.microphone_privacy !== undefined && raw.microphone_privacy !== null
          ? readMicrophonePrivacy(raw.microphone_privacy, deviceId)
          : null;
      const sharedChatRaw = isRecord(convRaw?.shared_chat) ? convRaw.shared_chat : null;
      const sharedChat =
        sharedChatRaw &&
        typeof sharedChatRaw.conversation_id === 'string' &&
        typeof sharedChatRaw.pairs === 'number' &&
        (sharedChatRaw.status === 'READY' || sharedChatRaw.status === 'RECONFIRM_REQUIRED')
          ? {
              conversation_id: sharedChatRaw.conversation_id,
              pairs: sharedChatRaw.pairs,
              status: sharedChatRaw.status as 'READY' | 'RECONFIRM_REQUIRED',
            }
          : null;
      return {
        device_id: deviceId,
        online: raw.online,
        voice: {
          state:
            typeof voiceSource.state === 'string'
              ? voiceSource.state
              : typeof voiceSource.voice_state === 'string'
                ? voiceSource.voice_state
                : null,
          pause_reason:
            typeof voiceSource.pause_reason === 'string'
              ? voiceSource.pause_reason
              : typeof voiceSource.voice_pause_reason === 'string'
                ? voiceSource.voice_pause_reason
                : null,
          autostart:
            typeof voiceSource.autostart === 'boolean'
              ? voiceSource.autostart
              : typeof voiceSource.voice_autostart === 'boolean'
                ? voiceSource.voice_autostart
                : null,
          muted:
            typeof voiceSource.muted === 'boolean'
              ? voiceSource.muted
              : typeof voiceSource.voice_muted === 'boolean'
                ? voiceSource.voice_muted
                : null,
          mic_owned:
            typeof voiceSource.mic_owned === 'boolean'
              ? voiceSource.mic_owned
              : typeof voiceSource.voice_mic_owned === 'boolean'
                ? voiceSource.voice_mic_owned
                : null,
          aec: typeof voiceSource.aec === 'string' ? voiceSource.aec : null,
          vad_tuning: typeof voiceSource.vad_tuning === 'string' ? voiceSource.vad_tuning : null,
          duplex_mode: typeof voiceSource.duplex_mode === 'string' ? voiceSource.duplex_mode : null,
          aec_frontend: parsedAec,
        },
        active_turn: activeTurn,
        last_turn: lastTurn,
        microphone_privacy: micPrivacy,
        conversation: convRaw || lastTurn
          ? {
              conversation_id:
                typeof convRaw?.conversation_id === 'string' ? convRaw.conversation_id : null,
              turns,
              ...(sharedChat ? { shared_chat: sharedChat } : {}),
            }
          : null,
      };
    });
  }

  controlDeviceMicrophone(
    deviceId: string,
    muted: boolean,
    context: ControlContext,
    signal?: AbortSignal,
  ): Promise<MicrophoneControlReceipt> {
    if (!isValidDeviceId(deviceId) || !readControlContext(context) || typeof muted !== 'boolean') {
      return Promise.reject(new ApiError(400, 'Invalid microphone intent'));
    }
    const revision = this.auth.getRevision('console');
    return this.authFetch(
      'console',
      `/api/devices/${pathPart(deviceId)}/voice/microphone`,
      {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          ...controlContextHeaders(context),
        },
        body: JSON.stringify({ muted }),
      },
      async (response) => {
        if (!response.ok) {
          return parseJsonOrThrow<MicrophoneControlReceipt>(response);
        }
        const value = await readExactJson(response, 4096);
        if (signal?.aborted || revision !== this.auth.getRevision('console')) {
          throw new Error('Microphone control scope changed');
        }
        return readMicrophoneControl(value, deviceId, muted, context.connection_generation);
      },
    );
  }

  continueDeviceVoiceConversation(
    deviceId: string,
    sourceConversationId: string,
    expectedConversationId: string | null,
    context: ControlContext,
    maxPairs = 2,
    signal?: AbortSignal,
  ): Promise<VoiceConversationHandoff> {
    if (
      !isValidDeviceId(deviceId) ||
      !readControlContext(context) ||
      !/^[A-Za-z0-9._-]{1,128}$/.test(sourceConversationId) ||
      (expectedConversationId !== null && !validVoiceConversationId(expectedConversationId)) ||
      !Number.isInteger(maxPairs) ||
      maxPairs < 1 ||
      maxPairs > 4
    ) {
      return Promise.reject(new ApiError(400, 'Invalid voice conversation handoff'));
    }
    const revision = this.auth.getRevision('console');
    return this.authFetch(
      'console',
      `/api/devices/${pathPart(deviceId)}/voice/conversation/continue`,
      {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          ...controlContextHeaders(context),
        },
        body: JSON.stringify({
          source_conversation_id: sourceConversationId,
          expected_conversation_id: expectedConversationId,
          max_pairs: maxPairs,
          allow_configured_voice_models: true,
        }),
      },
      async (response) => {
        if (!response.ok) {
          return parseJsonOrThrow<VoiceConversationHandoff>(response);
        }
        const value = await readExactJson(response, 4096);
        if (signal?.aborted || revision !== this.auth.getRevision('console')) {
          throw new Error('Voice conversation handoff scope changed');
        }
        return readVoiceConversationHandoff(value, deviceId, expectedConversationId, {
          id: sourceConversationId,
          maxPairs,
        });
      },
    );
  }

  voiceTask(taskId: string, signal?: AbortSignal): Promise<VoiceTaskSnapshot> {
    if (!validWorkflowTaskId(taskId)) {
      return Promise.reject(new Error('Invalid voice task identity'));
    }
    const revision = this.auth.getRevision('console');
    return this.authFetch(
      'console',
      `/api/operations/voice-tasks/${pathPart(taskId)}`,
      { signal },
      async (response) => {
        if (!response.ok) {
          return parseJsonOrThrow<VoiceTaskSnapshot>(response);
        }
        const value = await readExactJson(response, 65_536);
        if (signal?.aborted || revision !== this.auth.getRevision('console')) {
          throw new Error('Voice task scope changed');
        }
        return readVoiceTask(value, taskId);
      },
    );
  }

  cancelVoiceTask(taskId: string, signal?: AbortSignal): Promise<VoiceTaskSnapshot> {
    if (!validWorkflowTaskId(taskId)) {
      return Promise.reject(new Error('Invalid voice task identity'));
    }
    const revision = this.auth.getRevision('console');
    return this.authFetch(
      'console',
      `/api/operations/voice-tasks/${pathPart(taskId)}/cancel`,
      { method: 'POST', signal },
      async (response) => {
        if (!response.ok) {
          return parseJsonOrThrow<VoiceTaskSnapshot>(response);
        }
        const value = await readExactJson(response, 65_536);
        if (signal?.aborted || revision !== this.auth.getRevision('console')) {
          throw new Error('Voice task scope changed');
        }
        return readVoiceTask(value, taskId);
      },
    );
  }

  deviceOtaOperator(deviceId: string, signal?: AbortSignal): Promise<OtaOperatorState> {
    if (!isValidDeviceId(deviceId)) {
      return Promise.reject(new Error('Invalid device identity'));
    }
    const revision = this.auth.getRevision('console');
    return this.authFetch(
      'console',
      `/api/ota/devices/${pathPart(deviceId)}/operator`,
      { signal },
      async (response) => {
        if (!response.ok) {
          return parseJsonOrThrow<OtaOperatorState>(response);
        }
        const value = await readExactJson(response, 32_768);
        if (signal?.aborted || revision !== this.auth.getRevision('console')) {
          throw new Error('OTA operator scope changed');
        }
        return readOtaOperatorState(value, deviceId);
      },
    );
  }

  securityGovernanceLog(
    limit = 100,
    signal?: AbortSignal,
  ): Promise<SecurityGovernanceLog> {
    const bounded = Math.max(1, Math.min(500, Math.trunc(limit)));
    return this.authFetch<SecurityGovernanceLog>(
      'audit',
      `/api/tools/security-log?limit=${bounded}`,
      { signal },
    );
  }

  securityGovernanceMemory(
    limit = 100,
    signal?: AbortSignal,
  ): Promise<GovernanceMemoryLog> {
    const bounded = Math.max(1, Math.min(500, Math.trunc(limit)));
    const revision = this.auth.getRevision('audit');
    return this.authFetch(
      'audit',
      `/api/tools/security-log/memory?limit=${bounded}`,
      { signal },
      async (response) => {
        if (!response.ok) {
          return parseJsonOrThrow<GovernanceMemoryLog>(response);
        }
        const value = await readExactJson(response, 65_536);
        if (signal?.aborted || revision !== this.auth.getRevision('audit')) {
          throw new Error('Governance memory scope changed');
        }
        return readGovernanceMemoryLog(value);
      },
    );
  }

  toolAudit(signal?: AbortSignal): Promise<AuditStreamRecord[]> {
    return this.authFetch<AuditStreamRecord[]>('audit', '/api/tools/audit', { signal }).then(
      (rows) => {
        if (!Array.isArray(rows)) {
          throw new ApiError(502, 'Invalid tool audit response');
        }
        return rows;
      },
    );
  }

  approvalAudit(signal?: AbortSignal): Promise<AuditStreamRecord[]> {
    return this.authFetch<AuditStreamRecord[]>(
      'audit',
      '/api/tools/approval-log',
      { signal },
    ).then((rows) => {
      if (!Array.isArray(rows)) {
        throw new ApiError(502, 'Invalid approval audit response');
      }
      return rows;
    });
  }

  mobilePushStatus(signal?: AbortSignal): Promise<MobilePushStatus> {
    return this.authFetch<unknown>('console', '/api/notifications/push/status', {
      signal,
    }).then((raw) => readMobilePushStatus(raw));
  }

  registerMobilePush(
    body: MobilePushRegistrationInput,
    signal?: AbortSignal,
  ): Promise<MobilePushRegistrationReceipt> {
    if (
      (body.platform !== 'ios' && body.platform !== 'android') ||
      typeof body.push_token !== 'string' ||
      !/^[\x21-\x7e]{16,512}$/.test(body.push_token)
    ) {
      return Promise.reject(new Error('Invalid mobile push registration input'));
    }
    return this.authFetch<unknown>('console', '/api/notifications/push/registrations', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then((raw) => readMobilePushRegistrationReceipt(raw));
  }

  revokeMobilePush(
    registrationId: string,
    signal?: AbortSignal,
  ): Promise<{ schema_version: 1; revoked: true; registration_id: string }> {
    if (!validPushRegistrationId(registrationId)) {
      return Promise.reject(new Error('Invalid push registration identity'));
    }
    return this.authFetch<unknown>(
      'console',
      `/api/notifications/push/registrations/${pathPart(registrationId)}`,
      { method: 'DELETE', signal },
    ).then((raw) => {
      if (
        !isRecord(raw) ||
        raw.schema_version !== 1 ||
        raw.revoked !== true ||
        raw.registration_id !== registrationId
      ) {
        throw new ApiError(502, 'Invalid push revocation response');
      }
      return { schema_version: 1 as const, revoked: true as const, registration_id: registrationId };
    });
  }

  mobilePushDigest(signal?: AbortSignal): Promise<MobilePushDigest> {
    return this.authFetch<unknown>('console', '/api/notifications/push/digest', {
      signal,
    }).then((raw) => readMobilePushDigest(raw));
  }
}
