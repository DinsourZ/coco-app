import { Platform } from 'react-native';
import { requestRecordingPermissionsAsync, setAudioModeAsync, RecordingPresets, type AudioRecorder } from 'expo-audio';
import AudioModule from 'expo-audio/build/AudioModule';
import * as FileSystem from 'expo-file-system';
import { MAX_MOBILE_RECORDING_BYTES, MOBILE_RECORDING_MS, mobileRecordingBytes } from '@coco/protocol';
import { acquireNativeAudio } from './nativeAudioLease';

export interface NativeVoiceCapture {
  finish(): Promise<Uint8Array>;
  dispose(): Promise<void>;
}

/** User initiated foreground capture only. This module is loaded on button press. */
export async function prepareNativeVoiceCapture(signal: AbortSignal, callbacks: {
  onProgress(ms: number): void; onLimit(): void; onInterrupted(): void;
}): Promise<NativeVoiceCapture> {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') throw new Error('Native phone recording required');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) controller.abort();
  const check = () => { if (controller.signal.aborted) throw new Error('Recording cancelled'); };
  let release: (() => void) | null = null, recorder: AudioRecorder | null = null;
  let disposed: Promise<void> | null = null, finishing: Promise<Uint8Array> | null = null;
  let ready = false, stopping = false, started = 0;
  let stopped: Promise<void> | null = null;
  let tick: ReturnType<typeof setInterval> | undefined, deadline: ReturnType<typeof setTimeout> | undefined;
  let path: string | null = null;
  const clearTimers = () => { clearInterval(tick); clearTimeout(deadline); };
  const dispose = (): Promise<void> => {
    if (disposed) return disposed;
    clearTimers();
    disposed = (async () => {
      let failed = false;
      try {
        if (recorder) {
          const owned = recorder;
          path = recordingPath(owned.uri) ?? path;
          recorder = null;
          try { await (stopped ?? (stopped = owned.stop())); }
          catch { failed = true; }
          try { owned.release(); } catch { failed = true; }
        }
        if (path) {
          try { await FileSystem.deleteAsync(path, { idempotent: true }); } catch { failed = true; }
        }
        if (release) {
          try { await setAudioModeAsync({ allowsRecording: false, shouldPlayInBackground: false }); } catch { failed = true; }
        }
        if (failed) throw new Error('Native recording cleanup unavailable');
      } finally {
        signal.removeEventListener('abort', cancel);
        release?.();
      }
    })();
    return disposed;
  };
  controller.signal.addEventListener('abort', () => {
    if (ready && !finishing) void dispose().catch(() => {});
    callbacks.onInterrupted();
  }, { once: true });
  try {
    check();
    const permission = await requestRecordingPermissionsAsync(); check();
    if (!permission.granted) throw new Error('Microphone permission required');
    release = await acquireNativeAudio(controller); check();
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true,
      shouldPlayInBackground: false, shouldRouteThroughEarpiece: false, interruptionMode: 'doNotMix' }); check();
    const options = { ...RecordingPresets.HIGH_QUALITY, sampleRate: 22050, numberOfChannels: 1, bitRate: 32000 };
    // The pinned SDK native constructor takes flattened per-platform options.
    recorder = new AudioModule.AudioRecorder({ ...options,
      ...(Platform.OS === 'ios' ? options.ios : { ...options.android, maxFileSize: 65536 }) });
    await recorder.prepareToRecordAsync();
    path = recordingPath(recorder.uri); check();
    if (!path || !recorder.getStatus().canRecord) throw new Error('Microphone unavailable');
    recorder.record();
    if (!recorder.getStatus().isRecording) throw new Error('Microphone did not start');
    started = performance.now(); ready = true;
    deadline = setTimeout(callbacks.onLimit, MOBILE_RECORDING_MS);
    tick = setInterval(() => {
      if (controller.signal.aborted || stopping || !recorder) return;
      try {
        const status = recorder.getStatus();
        if (!status.isRecording || status.mediaServicesDidReset) { controller.abort(); return; }
        callbacks.onProgress(Math.min(MOBILE_RECORDING_MS, performance.now() - started));
      } catch { controller.abort(); }
    }, 100);
    return {
      dispose,
      finish: () => {
        if (finishing) return finishing;
        finishing = (async () => {
          clearTimers(); check();
          const owned = recorder;
          if (!owned || disposed) throw new Error('Recording ended');
          const duration = Math.max(performance.now() - started, owned.getStatus().durationMillis);
          stopping = true;
          try {
            stopped = owned.stop();
            await stopped; check();
            if (duration < 150 || duration > 7500 || !path) throw new Error('Record a shorter message');
            const info = await FileSystem.getInfoAsync(path); check();
            if (!info.exists || info.isDirectory || info.size < 16 || info.size > MAX_MOBILE_RECORDING_BYTES) throw new Error('Invalid recording size');
            const base64 = await FileSystem.readAsStringAsync(path, { encoding: FileSystem.EncodingType.Base64 }); check();
            return mobileRecordingBytes(base64);
          } finally { await dispose(); }
        })();
        return finishing;
      },
    };
  } catch (error) {
    await dispose().catch(() => {});
    throw error;
  }
}

function recordingPath(uri: string | null): string | null {
  if (!uri || !FileSystem.cacheDirectory) return null;
  const path = uri.startsWith('/') ? `file://${uri}` : uri;
  // Only accept the SDK's sandbox recording; never arbitrary URLs or paths.
  return path.startsWith(FileSystem.cacheDirectory) && !path.includes('/../') && path.endsWith('.m4a') ? path : null;
}
