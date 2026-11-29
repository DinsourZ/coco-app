// Playback and microphone setup share one OS audio session. Replacement waits
// for the preceding owner's native/file cleanup before changing audio mode.
let tail: Promise<void> = Promise.resolve();
let owner: AbortController | null = null;

export async function acquireNativeAudio(controller: AbortController): Promise<() => void> {
  if (controller.signal.aborted) throw new Error('Audio cancelled');
  owner?.abort();
  const previous = tail;
  let resolve!: () => void, released = false;
  tail = new Promise<void>(done => { resolve = done; });
  owner = controller;
  const release = () => {
    if (released) return;
    released = true;
    if (owner === controller) owner = null;
    resolve();
  };
  await previous;
  if (controller.signal.aborted) { release(); throw new Error('Audio cancelled'); }
  return release;
}
