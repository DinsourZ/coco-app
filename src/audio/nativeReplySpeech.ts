import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as FileSystem from 'expo-file-system';
import { generateChatRequestId, replyAudioBase64, validateReplyWav, type VoiceSpeechWavResult } from '@coco/protocol';
import type { PreparedReplySpeech } from './replySpeech';
import { acquireNativeAudio } from './nativeAudioLease';

let cacheReady: Promise<string> | null = null;
const liveFiles = new Set<string>();
function replyCache(): Promise<string> {
  if (!cacheReady) {
    cacheReady = (async () => {
      if (!FileSystem.cacheDirectory) throw new Error('Private audio cache unavailable');
      const directory = `${FileSystem.cacheDirectory}coco-reply-speech-v1/`;
      await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
      const old = await FileSystem.readDirectoryAsync(directory);
      for (const name of old.filter(name => /^speech-[0-9a-f]{32}\.wav$/.test(name)).slice(0, 64)) {
        const path = directory + name;
        if (!liveFiles.has(path)) await FileSystem.deleteAsync(path, { idempotent: true });
      }
      return directory;
    })().catch(() => { cacheReady = null; throw new Error('Private audio cache unavailable'); });
  }
  return cacheReady;
}

export async function prepareNativeReplySpeech(audio: VoiceSpeechWavResult, signal: AbortSignal): Promise<PreparedReplySpeech> {
  const metadata = validateReplyWav(audio.audio);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) controller.abort();
  const check = () => { if (controller.signal.aborted) throw new Error('Speech cancelled'); };
  let releaseLease: (() => void) | null = null, ready = false;
  let path: string | null = null;
  let player: AudioPlayer | null = null, released: Promise<void> | null = null;
  let rejectPlayback: ((error: Error) => void) | null = null;
  const dispose = (): Promise<void> => {
    if (released) return released;
    rejectPlayback?.(new Error('Speech cancelled')); rejectPlayback = null;
    if (player) {
      try { player.pause(); } catch { /* Release the same owner even if paused already. */ }
      try { player.remove(); } catch { /* SharedObject release remains necessary. */ }
      try { player.release(); } catch { /* Deleting this owner's file still follows. */ }
      player = null;
    }
    released = (path ? FileSystem.deleteAsync(path, { idempotent: true }) : Promise.resolve())
      .catch(() => { cacheReady = null; throw new Error('Audio cleanup failed'); })
      .finally(() => {
        if (path) liveFiles.delete(path);
        signal.removeEventListener('abort', cancel);
        releaseLease?.();
      });
    return released;
  };
  controller.signal.addEventListener('abort', () => { if (ready) void dispose().catch(() => {}); }, { once: true });
  try {
    releaseLease = await acquireNativeAudio(controller); check();
    const directory = await replyCache(); check();
    await setAudioModeAsync({ playsInSilentMode: false, allowsRecording: false, shouldPlayInBackground: false,
      shouldRouteThroughEarpiece: false, interruptionMode: 'doNotMix' });
    check();
    path = `${directory}speech-${generateChatRequestId()}.wav`;
    liveFiles.add(path);
    await FileSystem.writeAsStringAsync(path, replyAudioBase64(audio.audio), { encoding: FileSystem.EncodingType.Base64 });
    check();
    player = createAudioPlayer({ uri: path }, 100);
    player.loop = false;
    check();
    ready = true;
    return {
      dispose,
      play: (playSignal, onPlaying) => new Promise<void>((resolve, reject) => {
        if (!player || released || playSignal.aborted) { reject(new Error('Speech cancelled')); return; }
        const owned = player;
        let settled = false, playingObserved = false;
        let subscription: { remove(): void } | null = null;
        let deadline: ReturnType<typeof setTimeout> | undefined;
        const finish = (error?: Error) => {
          if (settled) return;
          settled = true; clearTimeout(deadline); subscription?.remove();
          playSignal.removeEventListener('abort', cancel); rejectPlayback = null;
          if (error) reject(error); else resolve();
        };
        const cancel = () => finish(new Error('Speech cancelled'));
        rejectPlayback = error => finish(error);
        try {
          subscription = owned.addListener('playbackStatusUpdate', status => {
            if (settled || playSignal.aborted) return;
            if (status.didJustFinish) { finish(); return; }
            if (status.playing && !playingObserved) { playingObserved = true; onPlaying(); }
          });
          playSignal.addEventListener('abort', cancel, { once: true });
          deadline = setTimeout(() => finish(new Error('Native playback completion unavailable')), metadata.durationMs + 10000);
          owned.play();
        } catch { finish(new Error('Native playback unavailable')); }
      }),
    };
  } catch {
    await dispose().catch(() => {});
    throw new Error('Native audio preparation unavailable');
  }
}
