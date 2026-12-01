export const CHAT_PURPOSES = [
  'DEFAULT_CHAT',
  'FAST_CHAT',
  'DEEP_REASONING',
  'TOOL_EXECUTION',
] as const;

export type ChatPurpose = (typeof CHAT_PURPOSES)[number];
export type ModelPurposeKey = ChatPurpose | 'VOICE' | 'EMBEDDING';

export interface ModelContextBudget {
  input_byte_limit: number;
  estimated_input_token_limit: number;
  reserved_output_tokens: number;
  context_window_tokens: number | null;
  window_source: 'DECLARED' | 'UNKNOWN';
  estimation: 'UTF8_BYTES_DIV_2';
  token_counts_exact: false;
  guarantees_provider_fit: false;
}

export interface ModelRuntimeLimits {
  connection_timeout_s: number;
  io_timeout_s: number;
  exchange_deadline_s: number;
  run_deadline_s: number;
  max_concurrency: number;
  retry_policy: 'NO_AUTOMATIC_RETRY';
}

function asNonNegInt(value: unknown, max = 2147483647): number | null {
  if (typeof value === 'bigint') {
    if (value < 0n || value > BigInt(max)) return null;
    return Number(value);
  }
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max) {
    return value;
  }
  return null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'bigint') {
    if (value < -BigInt(Number.MAX_SAFE_INTEGER) || value > BigInt(Number.MAX_SAFE_INTEGER)) {
      return null;
    }
    return Number(value);
  }
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function readPurposeProfiles(value: unknown): Partial<Record<ModelPurposeKey, string>> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const validKeys = new Set<string>([...CHAT_PURPOSES, 'VOICE', 'EMBEDDING']);
  return Object.fromEntries(
    Object.entries(value).filter(
      ([key, id]) =>
        validKeys.has(key) && typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,31}$/.test(id),
    ),
  ) as Partial<Record<ModelPurposeKey, string>>;
}

export function readModelContextBudget(value: unknown): ModelContextBudget | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const inputBytes = asNonNegInt(raw.input_byte_limit);
  const estTokens = asNonNegInt(raw.estimated_input_token_limit);
  const reservedOut = asNonNegInt(raw.reserved_output_tokens);
  if (
    inputBytes === null ||
    estTokens === null ||
    reservedOut === null ||
    reservedOut === 0 ||
    raw.estimation !== 'UTF8_BYTES_DIV_2' ||
    raw.token_counts_exact !== false ||
    raw.guarantees_provider_fit !== false ||
    estTokens !== Math.ceil(inputBytes / 2)
  ) {
    return null;
  }
  let windowTokens: number | null = null;
  if (raw.window_source === 'DECLARED') {
    const win = asNonNegInt(raw.context_window_tokens);
    if (win === null || win < 1) return null;
    windowTokens = win;
  } else if (raw.window_source !== 'UNKNOWN' || raw.context_window_tokens !== null) {
    return null;
  }
  return {
    input_byte_limit: inputBytes,
    estimated_input_token_limit: estTokens,
    reserved_output_tokens: reservedOut,
    context_window_tokens: windowTokens,
    window_source: raw.window_source,
    estimation: 'UTF8_BYTES_DIV_2',
    token_counts_exact: false,
    guarantees_provider_fit: false,
  };
}

export function readModelRuntimeLimits(value: unknown): ModelRuntimeLimits | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const conn = asNumber(raw.connection_timeout_s);
  const io = asNumber(raw.io_timeout_s);
  const exch = asNumber(raw.exchange_deadline_s);
  const run = asNumber(raw.run_deadline_s);
  const maxConc = asNonNegInt(raw.max_concurrency, 64);
  if (
    conn === null ||
    io === null ||
    exch === null ||
    run === null ||
    [conn, io, exch, run].some((v) => v < 0.1 || v > 120) ||
    maxConc === null ||
    maxConc < 1 ||
    raw.retry_policy !== 'NO_AUTOMATIC_RETRY' ||
    conn > Math.min(io, exch)
  ) {
    return null;
  }
  return {
    connection_timeout_s: conn,
    io_timeout_s: io,
    exchange_deadline_s: exch,
    run_deadline_s: run,
    max_concurrency: maxConc,
    retry_policy: 'NO_AUTOMATIC_RETRY',
  };
}

export function routingReasonLabel(value: unknown): string | null {
  const labels: Record<string, string> = {
    EXPLICIT_PROFILE: 'explicit profile',
    DEFAULT_PROFILE: 'default profile',
    PURPOSE_PROFILE: 'purpose route',
    REQUEST_CAPABILITY_MATCH: 'capability match',
    CAPABILITY_MATCH_FALLBACK: 'capability fallback',
    AUTHORIZED_FALLBACK: 'authorized fallback',
  };
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(labels, value)
    ? labels[value]
    : null;
}
