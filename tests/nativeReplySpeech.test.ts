import { afterEach, expect, it, vi } from 'vitest';
import { readReplyWav, replyAudioBase64, replySpeechSegments, validateReplyWav } from '@coco/protocol';
import { startReplySpeech, stopReplySpeech, type PreparedReplySpeech, type ReplySpeechState } from '../src/audio/replySpeech';
import { fixtureReplyAudio } from './fixtures/audio';

afterEach(() => { stopReplySpeech(); vi.restoreAllMocks(); });

it('accepts the canonical audio contract and rejects compressed, truncated and oversized bytes before native setup', async () => {
  const audio = fixtureReplyAudio();
  const response = new Response(audio.audio, { headers: { 'Content-Type': 'audio/wav', 'X-CoCo-Language': 'en-US', 'X-CoCo-Voice-Generation': '2' } });
  expect(await readReplyWav(response)).toMatchObject({ byteLength: 6444, durationMs: 200, sampleRate: 16000, generation: 2 });
  const compressed = audio.audio.slice(); new DataView(compressed.buffer).setUint16(20, 3, true);
  for (const bytes of [compressed, audio.audio.slice(0, 200), new Uint8Array(1000045)]) expect(() => validateReplyWav(bytes)).toThrow();
  await expect(readReplyWav(new Response(audio.audio, { headers: { 'Content-Type': 'text/html' } }))).rejects.toThrow();
});

it('keeps Chinese/English segmentation bounded and encodes temporary PCM without Node globals', () => {
  const text = '中文语音🦋。'.repeat(400), parts = replySpeechSegments(text);
  expect(parts.join('')).toBe(Array.from(text).slice(0, 2000).join(''));
  expect(parts.length).toBeLessThanOrEqual(32);
  expect(parts.every(part => Array.from(part).length <= 80 && !/[\ud800-\udfff]/u.test(part))).toBe(true);
  for (const length of [0, 1, 2, 3, 8193]) {
    const bytes = Uint8Array.from({ length }, (_, index) => index % 256);
    expect(replyAudioBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
  }
});

it('waits for real completion and resource cleanup before requesting the next segment', async () => {
  const order: string[] = [], finish: (() => void)[] = [], states: ReplySpeechState[] = [];
  const load = vi.fn(async (text: string) => { order.push(`load:${text}`); return fixtureReplyAudio(); });
  const job = startReplySpeech({ parts: ['first', 'second'], load, current: () => true, onState: state => states.push(state),
    prepare: async () => ({ play: async (_signal, onPlaying) => {
      onPlaying(); await new Promise<void>(resolve => finish.push(resolve));
    }, dispose: async () => { order.push('dispose'); } }) });
  await vi.waitFor(() => expect(finish).toHaveLength(1));
  expect(load).toHaveBeenCalledTimes(1); expect(states.at(-1)?.phase).toBe('playing');
  finish[0]();
  await vi.waitFor(() => expect(finish).toHaveLength(2));
  expect(order).toEqual(['load:first', 'dispose', 'load:second']);
  finish[1](); await job.done;
  expect(order).toEqual(['load:first', 'dispose', 'load:second', 'dispose']);
  expect(states.at(-1)).toEqual({ phase: 'finished', part: 2, total: 2 });
});

it('cancels pending synthesis and never plays a late reply or starts the next segment', async () => {
  let reply!: (audio: ReturnType<typeof fixtureReplyAudio>) => void;
  const prepare = vi.fn(), states: ReplySpeechState[] = [];
  const load = vi.fn(() => new Promise<ReturnType<typeof fixtureReplyAudio>>(resolve => { reply = resolve; }));
  const job = startReplySpeech({ parts: ['first', 'second'], load, prepare, current: () => true, onState: state => states.push(state) });
  await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
  job.cancel(); await job.done;
  reply(fixtureReplyAudio()); await Promise.resolve();
  expect(prepare).not.toHaveBeenCalled(); expect(load).toHaveBeenCalledOnce();
  expect(states.filter(state => state.phase === 'cancelled')).toHaveLength(1);
});

it('disposes a native player returned after cancellation without starting it', async () => {
  let acquire!: (audio: PreparedReplySpeech) => void;
  const prepare = vi.fn(() => new Promise<PreparedReplySpeech>(resolve => { acquire = resolve; }));
  const job = startReplySpeech({ parts: ['reply'], load: async () => fixtureReplyAudio(), prepare, current: () => true, onState: vi.fn() });
  await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce());
  job.cancel(); await job.done;
  const resource = { play: vi.fn(), dispose: vi.fn().mockResolvedValue(undefined) };
  acquire(resource);
  await vi.waitFor(() => expect(resource.dispose).toHaveBeenCalledOnce());
  expect(resource.play).not.toHaveBeenCalled();
});

it('ends on a segment failure without replaying the already played segment', async () => {
  const load = vi.fn().mockResolvedValueOnce(fixtureReplyAudio()).mockRejectedValueOnce(new Error('Provider unavailable'));
  const play = vi.fn().mockResolvedValue(undefined), dispose = vi.fn().mockResolvedValue(undefined), states: ReplySpeechState[] = [];
  const job = startReplySpeech({ parts: ['first', 'second', 'third'], load, current: () => true,
    prepare: async () => ({ play, dispose }), onState: state => states.push(state) });
  await job.done;
  expect(load).toHaveBeenCalledTimes(2); expect(play).toHaveBeenCalledOnce(); expect(dispose).toHaveBeenCalledOnce();
  expect(states.at(-1)?.phase).toBe('failed');
});

it('a late resource from a replaced owner cannot dispose or play the new owner', async () => {
  let acquire!: (audio: PreparedReplySpeech) => void;
  const oldPrepare = vi.fn(() => new Promise<PreparedReplySpeech>(resolve => { acquire = resolve; }));
  const old = startReplySpeech({ parts: ['old'], load: async () => fixtureReplyAudio(), prepare: oldPrepare, current: () => true, onState: vi.fn() });
  await vi.waitFor(() => expect(oldPrepare).toHaveBeenCalledOnce());
  const dispose = vi.fn().mockResolvedValue(undefined), play = vi.fn(() => new Promise<void>(() => {}));
  const next = startReplySpeech({ parts: ['new'], load: async () => fixtureReplyAudio(),
    prepare: async () => ({ play, dispose }), current: () => true, onState: vi.fn() });
  await old.done;
  await vi.waitFor(() => expect(play).toHaveBeenCalledOnce());
  const stale = { play: vi.fn(), dispose: vi.fn().mockResolvedValue(undefined) }; acquire(stale);
  await vi.waitFor(() => expect(stale.dispose).toHaveBeenCalledOnce());
  expect(stale.play).not.toHaveBeenCalled(); expect(dispose).not.toHaveBeenCalled();
  next.cancel(); await next.done;
  expect(dispose).toHaveBeenCalledOnce();
});
