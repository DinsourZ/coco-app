export type WorkflowTaskStatus =
  | 'admitted'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'uncertain';

export type WorkflowFinalResult = {
  schema_version: 1;
  task_id: string;
  storage: 'PERSISTED' | 'PROCESS_LOCAL';
} & (
  | {
      state: 'AVAILABLE';
      status: 'succeeded';
      text: string;
      text_chars: number;
      text_bytes: number;
    }
  | {
      state: 'NOT_READY' | 'UNAVAILABLE';
      status: WorkflowTaskStatus;
      text: null;
      text_chars: null;
      text_bytes: null;
    }
);

const VALID_STATUSES: readonly WorkflowTaskStatus[] = [
  'admitted',
  'running',
  'succeeded',
  'failed',
  'cancelled',
  'uncertain',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asExactInt(value: unknown): number | null {
  if (typeof value === 'bigint') {
    return value >= 0n && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null;
  }
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  let bytes = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp <= 0x7f) bytes += 1;
    else if (cp <= 0x7ff) bytes += 2;
    else if (cp <= 0xffff) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}

/**
 * Validates owner-scoped complete workflow final reply payloads (`GET /api/workflows/{id}/result`).
 * Rejects mismatched task IDs, lone UTF-16 surrogates, or inconsistent char/byte counts.
 */
export function readWorkflowFinalResult(value: unknown, expectedId: string): WorkflowFinalResult {
  if (!isRecord(value)) {
    throw new Error('Invalid workflow result response');
  }
  const version = asExactInt(value.schema_version);
  const taskId = value.task_id;
  const storage = value.storage;
  const status = value.status;

  if (
    version !== 1 ||
    typeof taskId !== 'string' ||
    !/^[A-Za-z0-9._-]{1,128}$/.test(taskId) ||
    taskId !== expectedId ||
    (storage !== 'PERSISTED' && storage !== 'PROCESS_LOCAL') ||
    typeof status !== 'string' ||
    !VALID_STATUSES.includes(status as WorkflowTaskStatus)
  ) {
    throw new Error('Invalid workflow result identity');
  }

  const base = {
    schema_version: 1 as const,
    task_id: taskId,
    storage: storage as 'PERSISTED' | 'PROCESS_LOCAL',
  };

  if (value.state === 'AVAILABLE') {
    if (
      status !== 'succeeded' ||
      typeof value.text !== 'string' ||
      /[\ud800-\udfff]/u.test(value.text)
    ) {
      throw new Error('Invalid complete workflow result');
    }
    const chars = Array.from(value.text).length;
    const bytes = utf8ByteLength(value.text);
    if (
      chars > 131_072 ||
      bytes > 524_288 ||
      asExactInt(value.text_chars) !== chars ||
      asExactInt(value.text_bytes) !== bytes
    ) {
      throw new Error('Invalid complete workflow result');
    }
    return {
      ...base,
      state: 'AVAILABLE',
      status: 'succeeded',
      text: value.text,
      text_chars: chars,
      text_bytes: bytes,
    };
  }

  const pending = status === 'admitted' || status === 'running';
  if (
    (value.state !== 'NOT_READY' && value.state !== 'UNAVAILABLE') ||
    (value.state === 'NOT_READY' && !pending) ||
    (value.state === 'UNAVAILABLE' && pending) ||
    value.text !== null ||
    value.text_chars !== null ||
    value.text_bytes !== null
  ) {
    throw new Error('Invalid unavailable workflow result');
  }

  return {
    ...base,
    state: value.state,
    status: status as WorkflowTaskStatus,
    text: null,
    text_chars: null,
    text_bytes: null,
  };
}
