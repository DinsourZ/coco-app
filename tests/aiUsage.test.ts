import { expect, it, vi } from 'vitest';
import { readAiTurnUsage } from '@coco/protocol';
import { HttpCoCoClient, InMemoryAuthStore } from '@coco/api-client';
import { SYNTHETIC_CONSOLE_TOKEN, SYNTHETIC_HTTPS_URL } from './fixtures/synthetic';

const usage = () => ({ source: 'provider_reported', scope: 'turn_responses', provider_calls: 3, reported_calls: 2,
  prompt_tokens: 8, completion_tokens: 4, total_tokens: 12, overflow: false, coverage: 'PARTIAL',
  profiles: [
    { profile_id: 'fast', provider_calls: 1, reported_calls: 1, prompt_tokens: 5, completion_tokens: 2, total_tokens: 7, overflow: false },
    { profile_id: 'reasoning', provider_calls: 2, reported_calls: 1, prompt_tokens: 3, completion_tokens: 2, total_tokens: 5, overflow: false },
  ] });

it('keeps multi-profile response coverage, reported zero and missing tokens distinct', () => {
  expect(readAiTurnUsage(usage())).toEqual(usage());
  const knownZero = { ...usage(), provider_calls: 1, reported_calls: 1, prompt_tokens: 0, completion_tokens: 0, total_tokens: 0,
    coverage: 'COMPLETE', profiles: [{ ...usage().profiles[0], prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }] };
  expect(readAiTurnUsage(knownZero)?.total_tokens).toBe(0);
  const unreported = { ...knownZero, reported_calls: 0, prompt_tokens: null, completion_tokens: null, total_tokens: null,
    coverage: 'UNAVAILABLE', profiles: [{ ...knownZero.profiles[0], reported_calls: 0, prompt_tokens: null, completion_tokens: null, total_tokens: null }] };
  expect(readAiTurnUsage(unreported)?.total_tokens).toBeNull();
  expect(readAiTurnUsage(undefined)).toBeNull();
});

it('discards impossible accounting and preserves saturated counts as partial lower bounds', () => {
  for (const value of [{ ...usage(), total_tokens: 13 }, { ...usage(), coverage: 'COMPLETE' },
    { ...usage(), provider_calls: 3.5 }, { ...usage(), profiles: [usage().profiles[0], usage().profiles[0]] }]) {
    expect(readAiTurnUsage(value)).toBeNull();
  }
  const profile = { profile_id: 'first', provider_calls: 1, reported_calls: 1,
    prompt_tokens: Number.MAX_SAFE_INTEGER, completion_tokens: 0, total_tokens: Number.MAX_SAFE_INTEGER, overflow: false };
  const overflow = { source: 'provider_reported', scope: 'turn_responses', ...profile,
    provider_calls: 2, reported_calls: 2, overflow: true, coverage: 'PARTIAL', profiles: [profile, { ...profile, profile_id: 'second' }] };
  expect(readAiTurnUsage(overflow)?.overflow).toBe(true);
});

it('optional invalid usage does not suppress a valid Chat answer or trigger another request', async () => {
  const auth = new InMemoryAuthStore(); auth.setToken('console', SYNTHETIC_CONSOLE_TOKEN);
  const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ conversation_id: 'synthetic-conversation', text: 'A valid response',
    tool_calls: [], ai_backend: 'openai_compatible', ai_usage: { ...usage(), total_tokens: -1 } })));
  const client = new HttpCoCoClient({ config: { baseUrl: SYNTHETIC_HTTPS_URL }, auth, fetchImpl });
  const reply = await client.chat('Read the observation');
  expect(reply.text).toBe('A valid response'); expect(reply.ai_usage).toBeNull(); expect(fetchImpl).toHaveBeenCalledOnce();
});

it('does not return old Chat content or accounting after the account changes', async () => {
  const auth = new InMemoryAuthStore(); auth.setToken('console', SYNTHETIC_CONSOLE_TOKEN);
  let respond!: (response: Response) => void;
  const fetchImpl = vi.fn(() => new Promise<Response>(resolve => { respond = resolve; }));
  const client = new HttpCoCoClient({ config: { baseUrl: SYNTHETIC_HTTPS_URL }, auth, fetchImpl });
  const pending = client.chat('A private observation');
  auth.clearAll();
  respond(new Response(JSON.stringify({ conversation_id: 'synthetic-conversation', text: 'Old account reply',
    tool_calls: [], ai_backend: 'openai_compatible', ai_usage: usage() })));
  await expect(pending).rejects.toThrow('scope changed');
});
