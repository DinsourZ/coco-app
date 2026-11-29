import { beforeEach, expect, it, vi } from 'vitest';
import { fixtureReplyAudio } from './fixtures/audio';

const mock = vi.hoisted(() => ({
  write: vi.fn(), removeFile: vi.fn(), createDirectory: vi.fn(), list: vi.fn(), mode: vi.fn(), create: vi.fn(),
  status: null as ((status: { playing: boolean; didJustFinish: boolean }) => void) | null,
  play: vi.fn(), pause: vi.fn(), remove: vi.fn(), release: vi.fn(), unsubscribe: vi.fn(),
}));
vi.mock('expo-file-system', () => ({ cacheDirectory: 'file:///synthetic-cache/', EncodingType: { Base64: 'base64' },
  makeDirectoryAsync: mock.createDirectory, readDirectoryAsync: mock.list, writeAsStringAsync: mock.write, deleteAsync: mock.removeFile }));
vi.mock('expo-audio', () => ({ setAudioModeAsync: mock.mode, createAudioPlayer: mock.create }));
beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks();
  mock.createDirectory.mockResolvedValue(undefined); mock.list.mockResolvedValue([]); mock.write.mockResolvedValue(undefined);
  mock.removeFile.mockResolvedValue(undefined); mock.mode.mockResolvedValue(undefined);
  mock.create.mockImplementation(() => ({ loop: false, play: mock.play, pause: mock.pause, remove: mock.remove, release: mock.release,
    addListener: (_event: string, callback: NonNullable<typeof mock.status>) => { mock.status = callback; return { remove: mock.unsubscribe }; } }));
});

it('plays a private temporary WAV and releases player/listeners/file after native completion', async () => {
  const { prepareNativeReplySpeech } = await import('../src/audio/nativeReplySpeech');
  const controller = new AbortController(), playing = vi.fn();
  const resource = await prepareNativeReplySpeech(fixtureReplyAudio(), controller.signal);
  const path = mock.write.mock.calls[0][0];
  expect(path).toMatch(/^file:\/\/\/synthetic-cache\/coco-reply-speech-v1\/speech-[0-9a-f]{32}\.wav$/);
  expect(mock.mode).toHaveBeenCalledWith(expect.objectContaining({ allowsRecording: false, shouldPlayInBackground: false }));
  const done = resource.play(controller.signal, playing);
  expect(playing).not.toHaveBeenCalled();
  mock.status!({ playing: true, didJustFinish: false });
  expect(playing).toHaveBeenCalledOnce();
  mock.status!({ playing: false, didJustFinish: true });
  await done; await resource.dispose(); await resource.dispose();
  expect(mock.pause).toHaveBeenCalledOnce(); expect(mock.remove).toHaveBeenCalledOnce(); expect(mock.release).toHaveBeenCalledOnce();
  expect(mock.unsubscribe).toHaveBeenCalledOnce(); expect(mock.removeFile).toHaveBeenCalledOnce();
  expect(mock.removeFile).toHaveBeenCalledWith(path, { idempotent: true });
});

it('removes late temporary audio after cancellation without creating a player', async () => {
  const { prepareNativeReplySpeech } = await import('../src/audio/nativeReplySpeech');
  let written!: () => void;
  mock.write.mockReturnValue(new Promise<void>(resolve => { written = resolve; }));
  const controller = new AbortController();
  const pending = prepareNativeReplySpeech(fixtureReplyAudio(), controller.signal);
  const rejected = expect(pending).rejects.toThrow();
  await vi.waitFor(() => expect(mock.write).toHaveBeenCalledOnce());
  controller.abort(); written(); await rejected;
  expect(mock.create).not.toHaveBeenCalled();
  expect(mock.removeFile).toHaveBeenCalledWith(mock.write.mock.calls[0][0], { idempotent: true });
});
