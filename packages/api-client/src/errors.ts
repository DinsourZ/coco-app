// Ported from CoCo OS platform/web/src/api/client.ts (MIT).
// Converts low-level HTTP/network errors into operator-safe UI text without
// leaking raw proxy bodies, stack traces, or echoed credentials.

import { ChatStreamError } from '@coco/protocol';

export class ApiError extends Error {
  status: number;
  errorCode?: string;
  body?: unknown;

  constructor(status: number, message: string, errorCode?: string, body?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errorCode = errorCode;
    this.body = body;
  }
}

const DEFINITE_WORKFLOW_REJECTION_CODES = new Set([
  'WORKFLOW_BUSY',
  'WORKFLOW_SHUTTING_DOWN',
  'WORKFLOW_STORAGE_UNAVAILABLE',
  'WORKFLOW_REVIEW_REQUIRED',
  'WORKFLOW_TARGET_REQUIRED',
  'WORKFLOW_PROFILE_UNAVAILABLE',
  'WORKFLOW_NO_REMAINING_STEPS',
  'WORKFLOW_ALREADY_CONTINUED',
  'WORKFLOW_NOT_FOUND',
  'TASK_CAPACITY',
  'TASK_STATE_UNAVAILABLE',
]);

/**
 * Returns true only when the server deterministically rejected a workflow
 * launch/continuation BEFORE admitting a new task for `request_id`.
 * Uncertain outcomes (`WORKFLOW_REQUEST_CONFLICT`, `WORKFLOW_CHANGED`, 502/504,
 * or network aborts) return false so the UI prompts inspection before retry.
 */
export function isDefiniteWorkflowRejection(error: unknown): boolean {
  if (!(error instanceof ApiError)) {
    return false;
  }
  if ([400, 401, 403, 404, 422, 429].includes(error.status)) {
    return true;
  }
  return Boolean(error.errorCode && DEFINITE_WORKFLOW_REJECTION_CODES.has(error.errorCode));
}

export function operatorErrorMessage(error: unknown, fallback = 'Request failed.'): string {
  if (error instanceof ApiError) {
    if (error.errorCode?.startsWith('ASR_')) {
      if (error.errorCode === 'ASR_DECODER_UNAVAILABLE') return 'Phone recording support is unavailable on this backend. Enable the mobile audio decoder.';
      if (error.errorCode === 'ASR_UNAVAILABLE') return 'Speech recognition is unavailable. Check the server voice setup.';
      if (error.errorCode === 'ASR_AUDIO_TOO_LARGE') return 'Recording is too long or too large. Record a shorter message.';
      if (error.errorCode === 'ASR_EMPTY') return 'No speech was recognized. Record again when ready.';
      if (error.errorCode === 'ASR_STALE') return 'Voice session changed. Record again when ready.';
      return 'Voice draft unavailable. Record again when ready.';
    }
    if (error.status === 401 || error.status === 403) {
      return 'Access denied — check the role-specific in-memory token.';
    }
    if (error.status === 404 && error.errorCode === 'CHAT_DEVICE_OFFLINE') {
      return 'The target device is offline. Connect it before sending a device command.';
    }
    if (error.status === 404 && error.errorCode === 'OTA_RELEASE_NOT_FOUND') {
      return 'Requested OTA release is not registered in the catalog.';
    }
    if (error.status === 404 && error.errorCode === 'DEVICE_NOT_REGISTERED') {
      return 'No retained authenticated device connection yet; complete one-time pairing on the device first.';
    }
    if (error.status === 404 && error.errorCode === 'INTERACTION_NOT_FOUND') {
      return 'Task interaction record is not available for the current Console account.';
    }
    if (error.status === 400 && error.errorCode === 'AI_PROFILE_UNAVAILABLE') {
      return 'Selected AI model profile is not currently configured.';
    }
    if (error.status === 409 && error.errorCode === 'AI_CONTEXT_TOO_LARGE') {
      return 'Request exceeds the model context budget. Shorten input or start a New Chat.';
    }
    if (error.status === 409 && error.errorCode === 'AI_MODEL_CAPABILITY_MISMATCH') {
      return 'No authorized model satisfies the requested capabilities; choose a compatible profile.';
    }
    if (error.status === 409 && error.errorCode === 'INTERACTION_CHANGED') {
      return 'Task or approval state changed during observation; refresh before continuing.';
    }
    if (error.status === 400 && error.errorCode === 'CONTROL_CONTEXT_INVALID') {
      return 'Control context is invalid. Refresh device state before confirming a command.';
    }
    if (error.status === 400 && error.errorCode === 'VOICE_RESET_INVALID') {
      return 'Invalid voice conversation reset request; refresh device voice status.';
    }
    if (error.status === 400 && error.errorCode === 'OTA_INVALID_CHANNEL') {
      return 'Unsupported OTA release channel.';
    }
    if (
      error.status === 400 &&
      (error.errorCode === 'OTA_SIGNATURE_REJECTED' ||
        error.errorCode === 'OTA_INVALID_SIGNATURE_ENCODING' ||
        error.errorCode === 'OTA_INVALID_SIGNATURE_SIZE')
    ) {
      return 'OTA release signature verification failed.';
    }
    if (error.status === 409) {
      if (error.errorCode === 'OTA_DEVICE_CHANGED') {
        return 'Device connection or build profile changed during observation; refresh device readiness.';
      }
      if (error.errorCode === 'OTA_PACKAGE_CONFLICT') {
        return 'A different signed OTA envelope is already registered under this package ID.';
      }
      if (error.errorCode === 'OTA_RELEASE_WITHDRAWN') {
        return 'Withdrawn OTA releases cannot be promoted.';
      }
      if (error.errorCode === 'OTA_CHANNEL_ROLLBACK_REFUSED') {
        return 'Release rollback index is below the active channel anti-rollback floor.';
      }
      if (error.errorCode === 'VOICE_CONVERSATION_CHANGED') {
        return 'Voice conversation changed; refresh device voice status before confirming again.';
      }
      if (error.errorCode === 'VOICE_RESET_BUSY') {
        return 'A voice conversation reset is already in progress; refresh shortly.';
      }
      if (error.errorCode === 'SPEAKER_VOLUME_UNAVAILABLE') {
        return 'This device firmware does not declare remote speaker volume control (speaker_volume_v1).';
      }
      if (error.errorCode === 'WORKFLOW_BUSY') {
        return 'Workflow capacity is full; wait for a running task to finish.';
      }
      if (error.errorCode === 'WORKFLOW_REVIEW_REQUIRED') {
        return 'Review the unconfirmed step and explicitly skip it before continuing.';
      }
      if (error.errorCode === 'WORKFLOW_TARGET_REQUIRED') {
        return 'Choose the target device explicitly before continuing device work.';
      }
      if (error.errorCode === 'WORKFLOW_PROFILE_UNAVAILABLE') {
        return 'Selected model profile is unavailable; choose an active profile.';
      }
      if (error.errorCode === 'WORKFLOW_NO_REMAINING_STEPS') {
        return 'No unstarted steps remain in this workflow.';
      }
      if (error.errorCode === 'WORKFLOW_ALREADY_CONTINUED') {
        return 'A continuation is already retained; open it instead of replaying steps.';
      }
      if (error.errorCode === 'WORKFLOW_REQUEST_CONFLICT') {
        return 'This workflow request is already retained; inspect its task before continuing.';
      }
      if (error.errorCode?.startsWith('WORKFLOW_')) {
        return 'Workflow state changed or is being saved. Refresh its checkpoint before continuing.';
      }
      if (error.errorCode === 'CONTROL_CONTEXT_STALE') {
        return 'Device connection changed. Refresh device state and confirm the command again.';
      }
      if (error.errorCode === 'CHAT_CANCELLED') {
        return 'This chat turn was cancelled. Previously executed actions are not rolled back, and pending approvals still require review.';
      }
      if (error.errorCode === 'CHAT_REQUEST_CONFLICT') {
        return 'Chat request ID was already used; not executed again.';
      }
      if (error.errorCode === 'CHAT_HISTORY_FULL') {
        return 'Saved conversation limit reached. Delete an older conversation before starting a new one.';
      }
      if (error.errorCode === 'CHAT_HISTORY_BUSY') {
        return 'This conversation is currently busy. Wait for the active request to finish.';
      }
      if (error.errorCode === 'CHAT_HISTORY_INCOMPLETE') {
        return 'Conversation history integrity could not be confirmed; request was not admitted. Start a New Chat and restate required context.';
      }
      if (error.errorCode === 'CHAT_HISTORY_GAP') {
        return 'Previous turn may still be running or unconfirmed; request was not admitted. Check prior tool/device outcomes first, then start a New Chat without blindly replaying actions.';
      }
      if (error.errorCode === 'CHAT_HISTORY_CONTEXT_TOO_LARGE') {
        return 'Latest saved turns exceed the model context budget; request was not admitted. Saved history remains viewable; start a New Chat to continue.';
      }
      if (error.errorCode === 'CHAT_HISTORY_CHANGED') {
        return 'Conversation history changed during execution; outcome and save state are unconfirmed. Inspect tool/device status before starting a New Chat.';
      }
      if (error.errorCode === 'CHAT_STOP_SUPERSEDED') {
        return 'This chat request was stopped. Send a new command only when ready.';
      }
      if (error.errorCode === 'CHAT_SESSION_CHANGED') {
        return 'The device connection changed. Check the device before sending a new command.';
      }
      return 'Device busy — wait for the current command or press STOP.';
    }
    if (error.status === 429) {
      if (error.errorCode === 'CREDENTIAL_RATE_LIMITED') {
        return 'Device credential mutations are rate-limited; wait briefly before retrying.';
      }
      return 'Too many requests — retry shortly.';
    }
    if (error.status >= 500) {
      if (error.errorCode === 'OPERATIONS_READ_BUSY') {
        return 'Operations readiness aggregation is busy; retry shortly.';
      }
      if (error.errorCode === 'OTA_READ_BUSY' || error.errorCode === 'OTA_WRITE_BUSY') {
        return 'OTA catalog capacity is busy; retry shortly.';
      }
      if (error.errorCode === 'OTA_CONFIG_CHANGED') {
        return 'OTA catalog configuration changed during the request; refresh before continuing.';
      }
      if (error.errorCode === 'OTA_CATALOG_FULL') {
        return 'OTA release catalog capacity reached; withdraw unpromoted releases first.';
      }
      if (
        error.errorCode === 'OTA_STORAGE_UNCONFIGURED' ||
        error.errorCode === 'OTA_STORAGE_UNAVAILABLE' ||
        error.errorCode === 'OTA_STORAGE_SCHEMA_MISMATCH'
      ) {
        return 'OTA catalog storage is unavailable or unconfigured on this backend.';
      }
      if (error.errorCode === 'OTA_TRUST_UNCONFIGURED' || error.errorCode === 'OTA_TRUST_KEYS_INVALID') {
        return 'OTA signing trust ring is unconfigured or invalid on this backend.';
      }
      if (error.errorCode === 'CHAT_CANCELLATION_CAPACITY') {
        return 'Chat cancellation registry is at capacity. Retry shortly; device STOP remains independently accessible.';
      }
      if (error.errorCode?.startsWith('CHAT_HISTORY_')) {
        return 'Conversation storage is temporarily unavailable; new request was not admitted.';
      }
      if (error.errorCode === 'TASK_CAPACITY') {
        return 'Task state capacity is full. Check operations status before retrying.';
      }
      if (error.errorCode === 'TASK_STATE_UNAVAILABLE') {
        return 'Task state is unavailable; the request was not admitted.';
      }
      if (error.errorCode === 'WORKFLOW_SHUTTING_DOWN') {
        return 'Workflow service is shutting down; no new task was started. Inspect retained tasks before retrying.';
      }
      if (error.errorCode === 'WORKFLOW_STORAGE_UNAVAILABLE') {
        return 'Workflow task storage is unavailable; the request was not admitted.';
      }
      return 'Backend temporarily unavailable.';
    }
    return `${fallback} (HTTP ${error.status})`;
  }
  if (error instanceof ChatStreamError) {
    if (error.code === 'CHAT_CANCELLED') {
      return 'This chat stream was cancelled. Previously executed actions are not rolled back, and pending approvals still require review.';
    }
    if (error.code === 'AI_CONTEXT_TOO_LARGE') {
      return 'Request exceeds the model context budget. Shorten input or start a New Chat.';
    }
    return 'Chat stream interrupted before completion. Check retained task and approval state before retrying.';
  }
  if (error instanceof TypeError) {
    return 'Network request failed. Check backend URL and TLS reachability.';
  }
  if (error instanceof Error && error.message.endsWith('access token is not set')) {
    return error.message;
  }
  return fallback;
}
