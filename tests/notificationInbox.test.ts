import { afterEach, expect, it, vi } from 'vitest';
import { notificationInboxView } from '@coco/protocol';
import { observeInbox } from '../src/notifications/inboxObserver';

const digest = () => ({ schema_version: 1, generated_at: 1700000000, grants_approval_or_control_authority: false,
  source_status: { approvals: 'AVAILABLE', sentinel: 'AVAILABLE', workflows: 'AVAILABLE' },
  owned_pending_approvals: { count: 1, has_more: false, items: [{ approval_id: 'approval-fixture', tool: 'device.status', expires_at: 1700000300 }] },
  active_sentinel_critical: { count: 1, items: [{ device_id: 'fixture-device', event_id: 'fixture-event', rule_id: 'OFFLINE', last_seen_at: 1700000000 }] },
  recent_terminal_workflows: { count: 1, items: [{ task_id: 'wf-fixture', status: 'uncertain', updated_at: 1700000000 }] } });
afterEach(() => vi.useRealTimers());

it('preserves navigation identities and distinguishes unknown, unavailable and unconfigured source coverage', () => {
  const view = notificationInboxView(digest());
  expect(view.approvals[0].id).toBe('approval-fixture'); expect(view.critical[0].deviceId).toBe('fixture-device');
  expect(view.workflows[0]).toEqual({ id: 'wf-fixture', status: 'uncertain', updatedAt: 1700000000 });
  expect(notificationInboxView({ ...digest(), source_status: undefined }).sources.sentinel).toBe('UNCONFIRMED');
  expect(notificationInboxView({ ...digest(), source_status: { approvals: 'UNAVAILABLE', sentinel: 'UNCONFIGURED', workflows: 'AVAILABLE' } }).sources)
    .toEqual({ approvals: 'UNAVAILABLE', sentinel: 'UNCONFIGURED', workflows: 'AVAILABLE' });
  expect(() => notificationInboxView({ ...digest(), owned_pending_approvals: { count: 0, items: [] } })).toThrow();
  expect(() => notificationInboxView({ ...digest(), recent_terminal_workflows: { count: 1, items: [{ task_id: '../replay', status: 'succeeded', updated_at: 1 }] } })).toThrow();
});

it('rejects unbounded, duplicated and inconsistent records before they can become navigation actions', () => {
  const value = digest(), pending = value.owned_pending_approvals.items[0];
  expect(() => notificationInboxView({ ...value, owned_pending_approvals: { count: 21, has_more: false, items: Array(21).fill(pending) } })).toThrow();
  expect(() => notificationInboxView({ ...value, owned_pending_approvals: { count: 2, has_more: false, items: [pending, pending] } })).toThrow();
  expect(() => notificationInboxView({ ...value, active_sentinel_critical: { count: 0, items: value.active_sentinel_critical.items } })).toThrow();
  expect(() => notificationInboxView({ ...value, generated_at: Infinity })).toThrow();
});

it('closing or retiring an inbox discards late private data and stops future polling', async () => {
  vi.useFakeTimers();
  let complete!: (value: unknown) => void, signal!: AbortSignal;
  const read = vi.fn((owned: AbortSignal) => { signal = owned; return new Promise(resolve => { complete = resolve; }); });
  const publish = vi.fn(), failed = vi.fn();
  const inbox = observeInbox({ read, current: () => true, monitor: () => true, onObservation: publish, onUnavailable: failed });
  inbox.stop(); expect(signal.aborted).toBe(true);
  complete(digest()); await vi.advanceTimersByTimeAsync(60000);
  expect(publish).not.toHaveBeenCalled(); expect(failed).not.toHaveBeenCalled(); expect(read).toHaveBeenCalledOnce();
});

it('retains read admission after timeout and coalesces repeated refreshes', async () => {
  vi.useFakeTimers();
  let complete!: (value: unknown) => void;
  const read = vi.fn(() => new Promise(resolve => { complete = resolve; })), publish = vi.fn(), failed = vi.fn();
  const inbox = observeInbox({ read, current: () => true, monitor: () => false, onObservation: publish, onUnavailable: failed });
  inbox.refresh(); inbox.refresh(); await vi.advanceTimersByTimeAsync(30000);
  expect(read).toHaveBeenCalledOnce(); expect(failed).toHaveBeenCalledOnce();
  complete(digest()); await vi.advanceTimersByTimeAsync(499);
  expect(publish).not.toHaveBeenCalled(); expect(read).toHaveBeenCalledOnce(); inbox.stop();
});

it('monitoring is explicit and a retired identity cannot publish a completed observation', async () => {
  vi.useFakeTimers();
  const read = vi.fn(async () => digest()), publish = vi.fn();
  const one = observeInbox({ read, current: () => true, monitor: () => false, onObservation: publish, onUnavailable: vi.fn() });
  await vi.advanceTimersByTimeAsync(60000); expect(read).toHaveBeenCalledOnce(); one.stop();
  let current = true;
  const two = observeInbox({ read, current: () => current, monitor: () => true, onObservation: publish, onUnavailable: vi.fn() });
  current = false; await vi.advanceTimersByTimeAsync(60000);
  expect(publish).toHaveBeenCalledOnce(); two.stop();
});
