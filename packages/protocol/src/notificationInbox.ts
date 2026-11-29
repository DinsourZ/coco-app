import { validWorkflowTaskId } from './workflows';

export type InboxSource = 'approvals' | 'sentinel' | 'workflows';
export type InboxAvailability = 'AVAILABLE' | 'UNAVAILABLE' | 'UNCONFIGURED' | 'UNCONFIRMED';
export interface NotificationInboxView {
  generatedAt: number;
  sources: Record<InboxSource, InboxAvailability>;
  approvalsHaveMore: boolean;
  approvals: Array<{ id: string; tool: string; expiresAt: number }>;
  critical: Array<{ deviceId: string; eventId: string; rule: string; lastSeenAt: number }>;
  workflows: Array<{ id: string; status: 'succeeded' | 'failed' | 'cancelled' | 'uncertain'; updatedAt: number }>;
}
const fail = (): never => { throw new Error('Notification inbox unavailable'); };
const obj = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : fail();
const text = (v: unknown, max = 128): string => typeof v === 'string' && v.length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/u.test(v) ? v : fail();
const time = (v: unknown): number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 253402300799 ? v : fail();
const group = (v: unknown, max: number): { items: unknown[]; has_more?: unknown } => {
  const row = obj(v);
  if (!Array.isArray(row.items) || row.items.length > max || row.count !== row.items.length) return fail();
  return row as { items: unknown[]; has_more?: unknown };
};

/** New inbox navigation consumes bounded facts from the existing digest API. */
export function notificationInboxView(value: unknown): NotificationInboxView {
  const v = obj(value);
  if (v.schema_version !== 1 || v.grants_approval_or_control_authority !== false) return fail();
  const generatedAt = time(v.generated_at);
  const sources = {} as NotificationInboxView['sources'];
  for (const key of ['approvals', 'sentinel', 'workflows'] as const) {
    if (v.source_status === undefined) sources[key] = 'UNCONFIRMED';
    else {
      const status = obj(v.source_status)[key];
      if (!['AVAILABLE', 'UNAVAILABLE', 'UNCONFIGURED'].includes(status as string)) return fail();
      sources[key] = status as InboxAvailability;
    }
  }
  const pending = group(v.owned_pending_approvals, 20), critical = group(v.active_sentinel_critical, 10), tasks = group(v.recent_terminal_workflows, 10);
  if (typeof pending.has_more !== 'boolean') return fail();
  const unique = new Set<string>();
  const identity = (key: string) => { if (unique.has(key)) return fail(); unique.add(key); };
  const approvals = pending.items.map(item => {
    const row = obj(item), id = text(row.approval_id);
    if (!/^[A-Za-z0-9._-]+$/.test(id)) return fail();
    identity(`approval:${id}`);
    return { id, tool: text(row.tool, 64), expiresAt: time(row.expires_at) };
  });
  const alerts = critical.items.map(item => {
    const row = obj(item), deviceId = text(row.device_id, 64), eventId = text(row.event_id, 64);
    identity(JSON.stringify(['critical', deviceId, eventId, row.rule_id]));
    return { deviceId, eventId, rule: text(row.rule_id, 64), lastSeenAt: time(row.last_seen_at) };
  });
  const workflows = tasks.items.map(item => {
    const row = obj(item), id = text(row.task_id);
    if (!validWorkflowTaskId(id) || !['succeeded', 'failed', 'cancelled', 'uncertain'].includes(row.status as string)) return fail();
    identity(`workflow:${id}`);
    return { id, status: row.status as NotificationInboxView['workflows'][number]['status'], updatedAt: time(row.updated_at) };
  });
  return { generatedAt, sources, approvalsHaveMore: pending.has_more, approvals, critical: alerts, workflows };
}
