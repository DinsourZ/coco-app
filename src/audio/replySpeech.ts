import { validateReplyWav, type VoiceSpeechWavResult } from '@coco/protocol';

export interface PreparedReplySpeech {
  play(signal: AbortSignal, onPlaying: () => void): Promise<void>;
  dispose(): Promise<void>;
}
export type PrepareReplySpeech = (audio: VoiceSpeechWavResult, signal: AbortSignal) => Promise<PreparedReplySpeech>;
export type ReplySpeechState = { phase: 'preparing' | 'playing' | 'finished' | 'cancelled' | 'failed'; part: number; total: number };
export interface ReplySpeechJob { signal: AbortSignal; cancel(): void; done: Promise<void> }

let active: ReplySpeechJob | null = null;
export function stopReplySpeech(): void { active?.cancel(); }

/** One owner spans synthesis, file preparation and native playback. */
export function startReplySpeech(options: {
  parts: readonly string[];
  load: (text: string, signal: AbortSignal) => Promise<VoiceSpeechWavResult>;
  current: () => boolean;
  onState: (state: ReplySpeechState) => void;
  prepare?: PrepareReplySpeech;
}): ReplySpeechJob {
  stopReplySpeech();
  if (!options.parts.length || options.parts.length > 32) throw new Error('Invalid speech sequence');
  const parts = [...options.parts], controller = new AbortController();
  const disposed = new WeakMap<PreparedReplySpeech, Promise<void>>();
  let prepared: PreparedReplySpeech | null = null, closed = false, part = 0;
  const current = () => !closed && active === job && !controller.signal.aborted && options.current();
  const dispose = (resource: PreparedReplySpeech) => {
    let done = disposed.get(resource);
    if (!done) {
      try { done = Promise.resolve(resource.dispose()); } catch { done = Promise.reject(new Error('Audio cleanup failed')); }
      disposed.set(resource, done);
    }
    return done;
  };
  const publish = (phase: ReplySpeechState['phase']) => options.onState({ phase, part, total: parts.length });
  const close = (phase: 'cancelled' | 'finished' | 'failed') => {
    if (closed) return;
    closed = true; controller.abort();
    if (prepared) void dispose(prepared).catch(() => {});
    if (active === job) active = null;
    publish(phase);
  };
  const requireCurrent = () => { if (!current()) throw new Error('Speech scope changed'); };
  async function bounded<T>(work: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined, cancel!: () => void;
    const interrupted = new Promise<never>((_, reject) => {
      cancel = () => reject(new Error('Speech cancelled'));
      controller.signal.addEventListener('abort', cancel, { once: true });
      if (controller.signal.aborted) cancel();
      timer = setTimeout(() => reject(new Error('Speech deadline exceeded')), 40000);
    });
    try { return await Promise.race([work, interrupted]); }
    finally { clearTimeout(timer); controller.signal.removeEventListener('abort', cancel); }
  }
  const job: ReplySpeechJob = { signal: controller.signal, cancel: () => close('cancelled'), done: Promise.resolve() };
  active = job;
  job.done = Promise.resolve().then(async () => {
    try {
      requireCurrent();
      const prepare = options.prepare ?? (await import('./nativeReplySpeech')).prepareNativeReplySpeech;
      requireCurrent();
      for (let index = 0; index < parts.length; index++) {
        part = index + 1; requireCurrent(); publish('preparing');
        let audio: VoiceSpeechWavResult | null = await bounded(options.load(parts[index], controller.signal));
        requireCurrent(); validateReplyWav(audio.audio);
        const acquiring = prepare(audio, controller.signal);
        // Native setup can return after cancellation. Its resource still has
        // exactly one disposer, even if it never became this owner's player.
        void acquiring.then(resource => { if (!current()) void dispose(resource).catch(() => {}); }, () => {});
        prepared = await bounded(acquiring); audio = null;
        requireCurrent();
        await bounded(prepared.play(controller.signal, () => {
          if (current()) publish('playing'); else close('cancelled');
        }));
        await bounded(dispose(prepared)); prepared = null;
        requireCurrent();
      }
      close('finished');
    } catch {
      if (!closed) close(options.current() ? 'failed' : 'cancelled');
    } finally {
      if (prepared) await dispose(prepared).catch(() => {});
    }
  });
  return job;
}
