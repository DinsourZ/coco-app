import type { AiTurnUsage, AiUsageTotals } from './types';

const maximum = BigInt(Number.MAX_SAFE_INTEGER);
const invalid = (): never => { throw new Error('Invalid optional model usage'); };
const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : invalid();
const count = (value: unknown): number => {
  const number = typeof value === 'bigint' && value >= 0n && value <= maximum ? Number(value) : value;
  return typeof number === 'number' && Number.isSafeInteger(number) && number >= 0 ? number : invalid();
};

function subtotal(value: Record<string, unknown>): AiUsageTotals & { provider_calls: number; reported_calls: number } {
  const calls = count(value.provider_calls), reported = count(value.reported_calls);
  if (reported > calls || typeof value.overflow !== 'boolean') return invalid();
  let prompt: number | null = null, completion: number | null = null, total: number | null = null;
  if (reported === 0) {
    if (value.prompt_tokens !== null || value.completion_tokens !== null || value.total_tokens !== null) return invalid();
  } else {
    prompt = count(value.prompt_tokens); completion = count(value.completion_tokens); total = count(value.total_tokens);
    if (prompt > total || completion > total || (!value.overflow && BigInt(prompt) + BigInt(completion) !== BigInt(total))) return invalid();
  }
  return { provider_calls: calls, reported_calls: reported, prompt_tokens: prompt, completion_tokens: completion, total_tokens: total, overflow: value.overflow };
}

/** Optional accounting cannot invalidate a valid reply or become invented zero usage. */
export function readAiTurnUsage(value: unknown): AiTurnUsage | null {
  try {
    const usage = object(value);
    if (usage.source !== 'provider_reported' || usage.scope !== 'turn_responses'
      || !Array.isArray(usage.profiles) || usage.profiles.length < 1 || usage.profiles.length > 5) return null;
    const totals = subtotal(usage), ids = new Set<string | null>();
    const profiles = usage.profiles.map(value => {
      const profile = object(value), summary = subtotal(profile), id = profile.profile_id;
      if (summary.provider_calls === 0 || !(id === null || (typeof id === 'string'
        && /^[a-z0-9][a-z0-9_-]{0,31}$/.exec(id)?.[0] === id)) || ids.has(id)) return invalid();
      ids.add(id);
      return { ...summary, profile_id: id };
    });
    let overflow = profiles.some(profile => profile.overflow);
    for (const key of ['provider_calls', 'reported_calls', 'prompt_tokens', 'completion_tokens', 'total_tokens'] as const) {
      const sum = profiles.reduce((sum, profile) => sum + BigInt(profile[key] ?? 0), 0n);
      overflow ||= sum > maximum;
      const expected = key.endsWith('_tokens') && totals.reported_calls === 0 ? null : Number(sum > maximum ? maximum : sum);
      if (totals[key] !== expected) return null;
    }
    if (totals.overflow !== overflow) return null;
    const coverage = overflow ? 'PARTIAL' : totals.reported_calls === 0 ? 'UNAVAILABLE'
      : totals.reported_calls === totals.provider_calls ? 'COMPLETE' : 'PARTIAL';
    if (usage.coverage !== coverage) return null;
    return { ...totals, source: 'provider_reported', scope: 'turn_responses', coverage, profiles };
  } catch { return null; }
}
