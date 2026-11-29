import { notificationInboxView, type NotificationInboxView } from '@coco/protocol';

/** Opening/monitoring the inbox performs reads only, with one admitted request. */
export function observeInbox(options: {
  read(signal: AbortSignal): Promise<unknown>;
  current(): boolean;
  monitor(): boolean;
  onObservation(view: NotificationInboxView): void;
  onUnavailable(): void;
}) {
  let closed = false, busy = false, queued = false, controller: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined, deadline: ReturnType<typeof setTimeout> | undefined;
  const current = () => !closed && options.current();
  const refresh = async () => {
    if (!current()) return;
    if (busy) { queued = true; return; }
    clearTimeout(timer); queued = false; busy = true;
    const request = new AbortController(); controller = request;
    let timedOut = false;
    deadline = setTimeout(() => { timedOut = true; request.abort(); if (current()) options.onUnavailable(); }, 10000);
    try {
      const result = await options.read(request.signal);
      if (current() && !request.signal.aborted) options.onObservation(notificationInboxView(result));
    } catch {
      if (current() && !timedOut) options.onUnavailable();
    } finally {
      clearTimeout(deadline); busy = false; controller = null;
      if (current() && (queued || options.monitor())) timer = setTimeout(() => void refresh(), queued ? 500 : 15000);
    }
  };
  void refresh();
  return { refresh: () => void refresh(), stop: () => {
    closed = true; clearTimeout(timer); clearTimeout(deadline); controller?.abort();
  } };
}
