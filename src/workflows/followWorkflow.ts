import type { WorkflowSnapshot } from '@coco/protocol';

const running = (snapshot: WorkflowSnapshot) => ['admitted', 'running'].includes(snapshot.task.status);

/** A read-only foreground observer; a timeout never authorizes another task run. */
export function followWorkflow(options: {
  initial: WorkflowSnapshot;
  read(taskId: string, signal: AbortSignal): Promise<WorkflowSnapshot>;
  current(): boolean;
  onObservation(snapshot: WorkflowSnapshot): void;
  onUnavailable(): void;
}) {
  let closed = false, busy = false, queued = false, active = running(options.initial);
  let controller: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined, deadline: ReturnType<typeof setTimeout> | undefined;
  const current = () => !closed && options.current();
  const refresh = async () => {
    if (!current()) return;
    if (busy) { queued = true; return; }
    clearTimeout(timer); busy = true; queued = false;
    const request = new AbortController(); controller = request;
    let failed = false;
    deadline = setTimeout(() => {
      failed = true; request.abort();
      if (current()) options.onUnavailable();
      // Keep admission until this actual read settles, even for a transport
      // that ignores cancellation. Repeated hints cannot pile up requests.
    }, 10000);
    try {
      const snapshot = await options.read(options.initial.task.task_id, request.signal);
      if (!current() || request.signal.aborted) return;
      if (snapshot.task.task_id !== options.initial.task.task_id) throw new Error('Task identity changed');
      active = running(snapshot);
      options.onObservation(snapshot);
    } catch {
      if (current() && !failed) { failed = true; options.onUnavailable(); }
    } finally {
      clearTimeout(deadline); controller = null; busy = false;
      if (current() && (active || queued)) {
        timer = setTimeout(() => void refresh(), failed ? 5000 : queued ? 250 : 2500);
      }
    }
  };
  if (active) void refresh();
  return {
    refresh: () => void refresh(),
    stop: () => { closed = true; queued = false; clearTimeout(timer); clearTimeout(deadline); controller?.abort(); },
  };
}
