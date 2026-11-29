import { expect, it, vi } from 'vitest';
import { HttpCoCoClient, InMemoryAuthStore, operatorErrorMessage } from '@coco/api-client';
import { mobileRecordingBytes, readMobileDraft, readMobileVoiceAvailability } from '@coco/protocol';
import { SYNTHETIC_HTTPS_URL, SYNTHETIC_CONSOLE_TOKEN } from './fixtures/synthetic';

const audio = new Uint8Array([0, 0, 0, 16, 102, 116, 121, 112, 77, 52, 65, 32, 0, 0, 0, 0]);
const draft = { schema_version: 1, mode: 'utterance', text: 'Synthetic recognized draft', language: 'en-US',
  generation: 1, received_bytes: 16000, duration_ms: 500 };
const availability = { schema_version: 1, state: 'CONFIGURED', reason: null, basis: 'CONFIGURATION',
  microphone_verified: false, language: 'en-US', generation: 1, content_type: 'audio/mp4', codec: 'aac',
  max_encoded_bytes: 131072, max_decoded_bytes: 262144, max_recording_ms: 7000 };
function setup(fetchImpl: typeof fetch) {
  const auth = new InMemoryAuthStore(); auth.setToken('console', SYNTHETIC_CONSOLE_TOKEN);
  return { auth, client: new HttpCoCoClient({ auth, config: { baseUrl: SYNTHETIC_HTTPS_URL }, fetchImpl }) };
}
it('posts actual M4A bytes with volatile Console auth and returns a validated draft only', async () => {
  const fetcher = vi.fn(async () => new Response(JSON.stringify(draft)));
  const { client } = setup(fetcher);
  expect(await client.transcribeMobileDraft(audio)).toEqual(draft);
  expect(fetcher).toHaveBeenCalledOnce();
  const [url, request] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe(`${SYNTHETIC_HTTPS_URL}/api/voice/transcribe/mobile`);
  expect(request.body).toBe(audio); expect(request.credentials).toBe('omit');
  expect((request.headers as Headers).get('Content-Type')).toBe('audio/mp4');
  expect((request.headers as Headers).get('Authorization')).toBe(`Bearer ${SYNTHETIC_CONSOLE_TOKEN}`);
});
it('discards an old transcript even after Console A→B→A while the request was pending', async () => {
  let respond!: (response: Response) => void;
  const { auth, client } = setup(() => new Promise(resolve => { respond = resolve; }));
  const work = client.transcribeMobileDraft(audio);
  auth.setToken('console', 'synthetic-rotated-console'); auth.setToken('console', SYNTHETIC_CONSOLE_TOKEN);
  respond(new Response(JSON.stringify(draft)));
  await expect(work).rejects.toThrow('scope changed');
});
it('rejects malformed, oversized and inconsistent audio/draft facts without inventing text', () => {
  expect(mobileRecordingBytes(Buffer.from(audio).toString('base64'))).toEqual(audio);
  expect(() => mobileRecordingBytes('!'.repeat(24))).toThrow();
  expect(() => mobileRecordingBytes('A'.repeat(180000))).toThrow();
  expect(() => readMobileDraft({ ...draft, duration_ms: 0 })).toThrow();
  expect(() => readMobileDraft({ ...draft, text: '' })).toThrow();
});
it('reports optional decoder absence without leaking a proxy body or retrying recognition', async () => {
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ detail: { error_code: 'ASR_DECODER_UNAVAILABLE' } }), { status: 503 }));
  const { client } = setup(fetcher);
  const error = await client.transcribeMobileDraft(audio).catch(error => error);
  expect(operatorErrorMessage(error)).toContain('mobile audio decoder'); expect(fetcher).toHaveBeenCalledOnce();
});

it('reads current voice configuration with no audio POST and rejects invented verification or incompatible limits', async () => {
  const fetcher = vi.fn(async () => new Response(JSON.stringify(availability)));
  const { client } = setup(fetcher);
  expect(await client.mobileVoiceAvailability()).toEqual(availability);
  expect(fetcher).toHaveBeenCalledOnce();
  const request = (fetcher.mock.calls[0] as unknown as [string, RequestInit])[1];
  expect(request.method).toBeUndefined(); expect(request.body).toBeUndefined();
  expect(() => readMobileVoiceAvailability({ ...availability, microphone_verified: true })).toThrow();
  expect(() => readMobileVoiceAvailability({ ...availability, max_recording_ms: 60000 })).toThrow();
  expect(() => readMobileVoiceAvailability({ ...availability, state: 'UNAVAILABLE', reason: null })).toThrow();
});
