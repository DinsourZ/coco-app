import { afterEach, expect, it, vi } from 'vitest';
import type { WorkflowSnapshot } from '@coco/protocol';
import { followWorkflow } from '../src/workflows/followWorkflow';

const snapshot = (status = 'running') => ({ task: { task_id: 'wf-follow-fixture', status } } as WorkflowSnapshot);
afterEach(() => vi.useRealTimers());

it('coalesces socket hints into one observation while a read is pending and stops polling after completion', async () => {
  vi.useFakeTimers();
  let respond!: (snapshot: WorkflowSnapshot) => void;
  const read = vi.fn(() => new Promise<WorkflowSnapshot>(resolve => { respond = resolve; }));
  const observed = vi.fn(), unavailable = vi.fn();
  const watcher = followWorkflow({ initial: snapshot(), read, current: () => true, onObservation: observed, onUnavailable: unavailable });
  watcher.refresh(); watcher.refresh();
  expect(read).toHaveBeenCalledOnce(); respond(snapshot());
  await vi.advanceTimersByTimeAsync(250);
  expect(read).toHaveBeenCalledTimes(2);
  respond(snapshot('succeeded'));
  await vi.advanceTimersByTimeAsync(30000);
  expect(read).toHaveBeenCalledTimes(2); expect(observed).toHaveBeenCalledTimes(2); expect(unavailable).not.toHaveBeenCalled();
  watcher.stop();
});

it('aborts observation on pause and discards a late response without reading or changing the task again', async () => {
  vi.useFakeTimers();
  let respond!: (snapshot: WorkflowSnapshot) => void;
  let signal!: AbortSignal;
  const read = vi.fn((_id: string, owned: AbortSignal) => {
    signal = owned; return new Promise<WorkflowSnapshot>(resolve => { respond = resolve; });
  });
  const observed = vi.fn(), unavailable = vi.fn();
  const watcher = followWorkflow({ initial: snapshot(), read, current: () => true, onObservation: observed, onUnavailable: unavailable });
  watcher.stop(); expect(signal.aborted).toBe(true);
  respond(snapshot('succeeded')); await vi.advanceTimersByTimeAsync(60000);
  expect(observed).not.toHaveBeenCalled(); expect(unavailable).not.toHaveBeenCalled(); expect(read).toHaveBeenCalledOnce();
});

it('reports a deadline but retains admission until the actual transport read finishes', async () => {
  vi.useFakeTimers();
  let respond!: (snapshot: WorkflowSnapshot) => void;
  const read = vi.fn(() => new Promise<WorkflowSnapshot>(resolve => { respond = resolve; }));
  const observed = vi.fn(), unavailable = vi.fn();
  const watcher = followWorkflow({ initial: snapshot(), read, current: () => true, onObservation: observed, onUnavailable: unavailable });
  await vi.advanceTimersByTimeAsync(10000); watcher.refresh(); watcher.refresh();
  await vi.advanceTimersByTimeAsync(30000);
  expect(unavailable).toHaveBeenCalledOnce(); expect(read).toHaveBeenCalledOnce();
  respond(snapshot('succeeded')); await vi.advanceTimersByTimeAsync(4999);
  expect(observed).not.toHaveBeenCalled(); expect(read).toHaveBeenCalledOnce();
  watcher.stop();
});

it('discards responses from a retired identity and never treats a different task as the followed task', async () => {
  vi.useFakeTimers();
  let current = true, respond!: (snapshot: WorkflowSnapshot) => void;
  const read = vi.fn(() => new Promise<WorkflowSnapshot>(resolve => { respond = resolve; }));
  const observed = vi.fn(), unavailable = vi.fn();
  const watcher = followWorkflow({ initial: snapshot(), read, current: () => current, onObservation: observed, onUnavailable: unavailable });
  current = false; respond(snapshot('succeeded')); await vi.advanceTimersByTimeAsync(30000);
  expect(observed).not.toHaveBeenCalled(); expect(read).toHaveBeenCalledOnce(); watcher.stop();
  current = true;
  const next = followWorkflow({ initial: snapshot(), read: async () => ({ ...snapshot(), task: { ...snapshot().task, task_id: 'different' } }),
    current: () => true, onObservation: observed, onUnavailable: unavailable });
  await vi.advanceTimersByTimeAsync(0);
  expect(observed).not.toHaveBeenCalled(); expect(unavailable).toHaveBeenCalledOnce(); next.stop();
});
