import { parseExactJson } from './exactJson';
import type { ChatResponse } from './types';

export interface InteractionEvent {
  schema_version: 1;
  type: string;
  request_id: string;
  conversation_id: string;
  task_id: string | null;
  sequence: number;
  timestamp: number;
  round: number;
  payload: Record<string, unknown>;
}

export class ChatStreamError extends Error {
  readonly code: string;
  readonly status: number;
  readonly taskId: string | null;

  constructor(
    code: string,
    message = 'Stream interrupted; inspect completed tool/device effects before retrying.',
    status = 502,
    taskId: string | null = null,
  ) {
    super(message);
    this.name = 'ChatStreamError';
    this.code = code;
    this.status = status;
    this.taskId = taskId;
  }
}

const STREAM_EVENT_TYPES = new Set([
  'interaction.started',
  'interaction.phase_changed',
  'response.started',
  'response.delta',
  'response.round_completed',
  'response.completed',
  'tool.requested',
  'tool.started',
  'tool.completed',
  'approval.required',
  'interaction.cancelled',
  'interaction.failed',
]);

function isObj(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isIdentity(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(value);
}

function normalizeBigints(value: unknown, taskId: string | null): unknown {
  if (typeof value === 'bigint') {
    if (value < -BigInt(Number.MAX_SAFE_INTEGER) || value > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new ChatStreamError('CHAT_STREAM_INVALID', undefined, 502, taskId);
    }
    return Number(value);
  }
  if (Array.isArray(value)) return value.map((item) => normalizeBigints(item, taskId));
  if (isObj(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, normalizeBigints(v, taskId)]),
    );
  }
  return value;
}

export async function readChatStream(
  response: Response,
  requestId: string,
  conversationId: string | undefined,
  onEvent: (event: InteractionEvent) => void,
  signal?: AbortSignal,
): Promise<ChatResponse> {
  if (!response.body || typeof response.body.getReader !== 'function') {
    throw new ChatStreamError('CHAT_STREAM_UNAVAILABLE');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let pending = '';
  let total = 0;
  let sequence = 0;
  let round = 0;
  let native = false;
  let roundChars = 0;
  let taskId: string | null = null;

  const abort = () => {
    void reader.cancel().catch(() => {});
  };
  signal?.addEventListener('abort', abort, { once: true });

  try {
    while (true) {
      if (signal?.aborted) throw new Error('AbortError');
      const result = await reader.read();
      if (signal?.aborted) throw new Error('AbortError');
      if (result.done) {
        throw new ChatStreamError('CHAT_STREAM_DISCONNECTED', undefined, 502, taskId);
      }
      total += result.value.byteLength;
      if (total > 8_388_608) {
        throw new ChatStreamError('CHAT_STREAM_LIMIT', undefined, 502, taskId);
      }
      pending += decoder.decode(result.value, { stream: true });
      let delimiter: RegExpExecArray | null;
      while ((delimiter = /\r?\n\r?\n/.exec(pending))) {
        const frame = pending.slice(0, delimiter.index);
        pending = pending.slice(delimiter.index + delimiter[0].length);
        if (new TextEncoder().encode(frame).length > 524_288) {
          throw new ChatStreamError('CHAT_STREAM_LIMIT', undefined, 502, taskId);
        }
        const data = frame
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).replace(/^ /, ''))
          .join('\n');
        if (!data) continue;
        const event = normalizeBigints(parseExactJson(data, 524_288), taskId);
        if (
          !isObj(event) ||
          event.schema_version !== 1 ||
          !STREAM_EVENT_TYPES.has(String(event.type)) ||
          event.request_id !== requestId ||
          typeof event.conversation_id !== 'string' ||
          event.conversation_id.length > 128 ||
          (conversationId !== undefined && event.conversation_id !== conversationId) ||
          (event.task_id !== null && !isIdentity(event.task_id)) ||
          typeof event.sequence !== 'number' ||
          !Number.isSafeInteger(event.sequence) ||
          event.sequence < 1 ||
          typeof event.timestamp !== 'number' ||
          !Number.isFinite(event.timestamp) ||
          event.timestamp <= 0 ||
          typeof event.round !== 'number' ||
          !Number.isInteger(event.round) ||
          event.round < 0 ||
          event.round > 5 ||
          !isObj(event.payload)
        ) {
          throw new ChatStreamError('CHAT_STREAM_INVALID', undefined, 502, taskId);
        }
        if (event.sequence <= sequence) continue;
        if (event.sequence !== sequence + 1) {
          throw new ChatStreamError('CHAT_STREAM_GAP', undefined, 502, taskId);
        }
        sequence = event.sequence;
        if (event.task_id !== null) {
          if (taskId !== null && taskId !== event.task_id) {
            throw new ChatStreamError('CHAT_STREAM_INVALID', undefined, 502, null);
          }
          taskId = event.task_id;
        }
        if (event.type === 'response.started') {
          if (
            event.round !== round + 1 ||
            !['NATIVE', 'BUFFERED'].includes(String(event.payload.mode))
          ) {
            throw new ChatStreamError('CHAT_STREAM_INVALID', undefined, 502, taskId);
          }
          round = event.round;
          native = event.payload.mode === 'NATIVE';
          roundChars = 0;
        } else if (event.type === 'response.delta') {
          if (!native || event.round !== round || typeof event.payload.text !== 'string') {
            throw new ChatStreamError('CHAT_STREAM_INVALID', undefined, 502, taskId);
          }
          roundChars += event.payload.text.length;
          if (roundChars > 262_144) {
            throw new ChatStreamError('CHAT_STREAM_LIMIT', undefined, 502, taskId);
          }
        }
        if (event.type === 'interaction.failed' || event.type === 'interaction.cancelled') {
          onEvent(event as unknown as InteractionEvent);
          throw new ChatStreamError(
            typeof event.payload.code === 'string' &&
              /^[A-Z][A-Z0-9_]{1,80}$/.test(event.payload.code)
              ? event.payload.code
              : 'CHAT_STREAM_FAILED',
            undefined,
            typeof event.payload.status_code === 'number' &&
              Number.isInteger(event.payload.status_code) &&
              event.payload.status_code >= 400 &&
              event.payload.status_code <= 599
              ? event.payload.status_code
              : 502,
            taskId,
          );
        }
        if (event.type === 'response.completed') {
          const final = event.payload.response;
          if (
            !isObj(final) ||
            final.conversation_id !== event.conversation_id ||
            typeof final.text !== 'string' ||
            (final.task_id !== undefined &&
              final.task_id !== null &&
              (!isIdentity(final.task_id) || (taskId !== null && final.task_id !== taskId))) ||
            final.text.length > 262_144 ||
            !['openai_compatible', 'fallback_parser'].includes(String(final.ai_backend)) ||
            !Array.isArray(final.tool_calls) ||
            final.tool_calls.length > 64
          ) {
            throw new ChatStreamError('CHAT_STREAM_INVALID', undefined, 502, taskId);
          }
          onEvent(event as unknown as InteractionEvent);
          return final as unknown as ChatResponse;
        }
        onEvent(event as unknown as InteractionEvent);
      }
      if (pending.length > 524_288) {
        throw new ChatStreamError('CHAT_STREAM_LIMIT', undefined, 502, taskId);
      }
    }
  } catch (error) {
    if (error instanceof ChatStreamError) throw error;
    if (signal?.aborted || (error instanceof Error && error.message === 'AbortError')) {
      throw error;
    }
    throw new ChatStreamError('CHAT_STREAM_INVALID', undefined, 502, taskId);
  } finally {
    signal?.removeEventListener('abort', abort);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
