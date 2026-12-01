export interface PersonalityPreferences {
  name: string;
  description: string;
  style: 'friendly' | 'concise' | 'formal';
  language: 'auto' | 'zh-CN' | 'en-US';
  voice_profile: string | null;
  expression: 'restrained' | 'expressive';
  verbosity: 'brief' | 'balanced' | 'detailed';
}

export interface PersonalitySnapshot {
  schema_version: 1;
  state: 'DEFAULT' | 'SAVED' | 'INVALID';
  preferences: PersonalityPreferences;
  memory_id: string | null;
  expires_at: number | null;
  grants_control_authority: false;
  changes_voice_configuration: false;
}

function asNumber(value: unknown): number {
  if (typeof value === 'bigint') {
    return value >= 0n && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : NaN;
  }
  return typeof value === 'number' && Number.isFinite(value) ? value : NaN;
}

function isPlainText(value: unknown, minLen: number, maxLen: number): value is string {
  if (typeof value !== 'string') return false;
  if (value !== value.trim()) return false;
  const chars = Array.from(value);
  if (chars.length < minLen || chars.length > maxLen) return false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return false;
  }
  return true;
}

export function validatePersonalityPreferences(value: unknown): PersonalityPreferences {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid personality preferences');
  }
  const p = value as Record<string, unknown>;
  if (
    !isPlainText(p.name, 1, 24) ||
    !isPlainText(p.description, 0, 40) ||
    !['friendly', 'concise', 'formal'].includes(String(p.style)) ||
    !['auto', 'zh-CN', 'en-US'].includes(String(p.language)) ||
    !['restrained', 'expressive'].includes(String(p.expression)) ||
    !['brief', 'balanced', 'detailed'].includes(String(p.verbosity)) ||
    (p.voice_profile !== null &&
      (typeof p.voice_profile !== 'string' || !/^[A-Za-z0-9._-]{1,32}$/.test(p.voice_profile)))
  ) {
    throw new Error('Invalid personality preferences');
  }
  return {
    name: p.name,
    description: p.description,
    style: p.style as PersonalityPreferences['style'],
    language: p.language as PersonalityPreferences['language'],
    voice_profile: p.voice_profile as string | null,
    expression: p.expression as PersonalityPreferences['expression'],
    verbosity: p.verbosity as PersonalityPreferences['verbosity'],
  };
}

export function readPersonalitySnapshot(raw: unknown): PersonalitySnapshot {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Personality preferences unavailable');
  }
  const row = raw as Record<string, unknown>;
  const version = asNumber(row.schema_version);
  const expiresAt = row.expires_at === null ? null : asNumber(row.expires_at);
  if (
    version !== 1 ||
    !['DEFAULT', 'SAVED', 'INVALID'].includes(String(row.state)) ||
    row.grants_control_authority !== false ||
    row.changes_voice_configuration !== false ||
    (row.memory_id !== null &&
      (typeof row.memory_id !== 'string' || !/^[A-Za-z0-9._-]{12,40}$/.test(row.memory_id))) ||
    (expiresAt !== null && (!Number.isFinite(expiresAt) || expiresAt <= 0))
  ) {
    throw new Error('Personality preferences unavailable');
  }
  let preferences: PersonalityPreferences;
  try {
    preferences = validatePersonalityPreferences(row.preferences);
  } catch {
    throw new Error('Personality preferences unavailable');
  }
  return {
    schema_version: 1,
    state: row.state as PersonalitySnapshot['state'],
    preferences,
    memory_id: row.memory_id as string | null,
    expires_at: expiresAt,
    grants_control_authority: false,
    changes_voice_configuration: false,
  };
}
