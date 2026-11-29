import { beforeEach, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  permission: vi.fn(), mode: vi.fn(), construct: vi.fn(), prepare: vi.fn(), stop: vi.fn(),
  record: vi.fn(), status: vi.fn(), release: vi.fn(), info: vi.fn(), read: vi.fn(), remove: vi.fn(),
}));
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('expo-audio', () => ({ requestRecordingPermissionsAsync: mock.permission, setAudioModeAsync: mock.mode,
  RecordingPresets: { HIGH_QUALITY: { extension: '.m4a', ios: {}, android: { audioEncoder: 'aac', outputFormat: 'mpeg4' } } } }));
vi.mock('expo-audio/build/AudioModule', () => ({ default: { AudioRecorder: function(options: unknown) {
  mock.construct(options);
  return { uri: '/synthetic-cache/Audio/recording-fixture.m4a', prepareToRecordAsync: mock.prepare,
    record: mock.record, getStatus: mock.status, stop: mock.stop, release: mock.release };
} } }));
vi.mock('expo-file-system', () => ({ cacheDirectory: 'file:///synthetic-cache/', EncodingType: { Base64: 'base64' },
  getInfoAsync: mock.info, readAsStringAsync: mock.read, deleteAsync: mock.remove }));
const callbacks = () => ({ onProgress: vi.fn(), onLimit: vi.fn(), onInterrupted: vi.fn() });
const bytes = new Uint8Array([0, 0, 0, 16, 102, 116, 121, 112, 77, 52, 65, 32, 0, 0, 0, 0]);
beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks();
  mock.permission.mockResolvedValue({ granted: true }); mock.mode.mockResolvedValue(undefined);
  mock.prepare.mockResolvedValue(undefined); mock.stop.mockResolvedValue(undefined);
  mock.status.mockReturnValue({ canRecord: true, isRecording: true, durationMillis: 500 });
  mock.info.mockResolvedValue({ exists: true, isDirectory: false, size: bytes.length });
  mock.read.mockResolvedValue(Buffer.from(bytes).toString('base64')); mock.remove.mockResolvedValue(undefined);
});

it('returns actual bounded recording bytes after stopping, then removes the private file and releases native ownership', async () => {
  const { prepareNativeVoiceCapture } = await import('../src/audio/nativeVoiceCapture');
  const capture = await prepareNativeVoiceCapture(new AbortController().signal, callbacks());
  expect(mock.construct).toHaveBeenCalledWith(expect.objectContaining({ numberOfChannels: 1, bitRate: 32000, audioEncoder: 'aac', maxFileSize: 65536 }));
  expect(await capture.finish()).toEqual(bytes);
  await capture.dispose();
  expect(mock.stop).toHaveBeenCalledOnce(); expect(mock.release).toHaveBeenCalledOnce();
  expect(mock.remove).toHaveBeenCalledWith('file:///synthetic-cache/Audio/recording-fixture.m4a', { idempotent: true });
  expect(mock.mode).toHaveBeenLastCalledWith({ allowsRecording: false, shouldPlayInBackground: false });
});

it('does not open a recorder after a late permission grant to a cancelled request', async () => {
  let grant!: (value: { granted: boolean }) => void;
  mock.permission.mockReturnValue(new Promise(resolve => { grant = resolve; }));
  const { prepareNativeVoiceCapture } = await import('../src/audio/nativeVoiceCapture');
  const controller = new AbortController();
  const pending = prepareNativeVoiceCapture(controller.signal, callbacks());
  const failed = expect(pending).rejects.toThrow('cancelled');
  controller.abort(); grant({ granted: true }); await failed;
  expect(mock.construct).not.toHaveBeenCalled(); expect(mock.mode).not.toHaveBeenCalled();
});

it('denied permission never starts the microphone', async () => {
  mock.permission.mockResolvedValue({ granted: false });
  const { prepareNativeVoiceCapture } = await import('../src/audio/nativeVoiceCapture');
  await expect(prepareNativeVoiceCapture(new AbortController().signal, callbacks())).rejects.toThrow('permission');
  expect(mock.construct).not.toHaveBeenCalled();
});

it('cancellation stops capture without returning audio or reading the file', async () => {
  const { prepareNativeVoiceCapture } = await import('../src/audio/nativeVoiceCapture');
  const controller = new AbortController(), cb = callbacks();
  const capture = await prepareNativeVoiceCapture(controller.signal, cb);
  controller.abort(); await capture.dispose();
  await expect(capture.finish()).rejects.toThrow();
  expect(cb.onInterrupted).toHaveBeenCalledOnce();
  expect(mock.stop).toHaveBeenCalledOnce(); expect(mock.release).toHaveBeenCalledOnce();
  expect(mock.remove).toHaveBeenCalledOnce(); expect(mock.read).not.toHaveBeenCalled();
});

it('replacement audio waits until the microphone has actually stopped and its file has been deleted', async () => {
  let stopped!: () => void;
  mock.stop.mockReturnValue(new Promise<void>(resolve => { stopped = resolve; }));
  const { prepareNativeVoiceCapture } = await import('../src/audio/nativeVoiceCapture');
  const { acquireNativeAudio } = await import('../src/audio/nativeAudioLease');
  const capture = await prepareNativeVoiceCapture(new AbortController().signal, callbacks());
  let granted = false;
  const next = acquireNativeAudio(new AbortController()).then(release => { granted = true; return release; });
  await vi.waitFor(() => expect(mock.stop).toHaveBeenCalledOnce());
  expect(granted).toBe(false); stopped();
  const release = await next;
  expect(mock.remove).toHaveBeenCalledOnce(); expect(mock.release).toHaveBeenCalledOnce();
  release(); await capture.dispose();
});

it('rejects oversized native files before reading or uploading their contents', async () => {
  mock.info.mockResolvedValue({ exists: true, isDirectory: false, size: 131073 });
  const { prepareNativeVoiceCapture } = await import('../src/audio/nativeVoiceCapture');
  const capture = await prepareNativeVoiceCapture(new AbortController().signal, callbacks());
  await expect(capture.finish()).rejects.toThrow('size');
  expect(mock.read).not.toHaveBeenCalled(); expect(mock.remove).toHaveBeenCalledOnce();
});

it('still removes audio and resets recording mode if native stop or release fails', async () => {
  mock.stop.mockRejectedValue(new Error('synthetic native stop error'));
  mock.release.mockImplementationOnce(() => { throw new Error('synthetic release error'); });
  const { prepareNativeVoiceCapture } = await import('../src/audio/nativeVoiceCapture');
  const capture = await prepareNativeVoiceCapture(new AbortController().signal, callbacks());
  await expect(capture.finish()).rejects.toThrow();
  expect(mock.remove).toHaveBeenCalledOnce();
  expect(mock.mode).toHaveBeenLastCalledWith({ allowsRecording: false, shouldPlayInBackground: false });
  expect(mock.read).not.toHaveBeenCalled();
});
