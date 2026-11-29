import { validWorkflowTaskId } from './workflows';

export type RetainedTaskStatus = 'admitted' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'uncertain';
export interface RetainedTask {
  id: string; kind: string; status: RetainedTaskStatus; createdAt: number; updatedAt: number;
  summary: string; resultSummary: string | null; errorCategory: string | null; parentId: string | null;
}
export interface OwnedTaskHistory { configured: boolean; tasks: RetainedTask[] }
const fail = (): never => { throw new Error('Task history unavailable'); };
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : fail();
const text = (value: unknown, max: number) => typeof value === 'string' && Array.from(value).length > 0 && Array.from(value).length <= max
  && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value) ? value : fail();
const optional = (value: unknown, max: number) => value == null ? null : text(value, max);
const timestamp = (value: unknown) => {
  const time = typeof value === 'bigint' ? Number(value) : value;
  return typeof time === 'number' && Number.isFinite(time) && time >= 0 && time <= 253402300799 ? time : fail();
};

/** The caller always requests mine=true; private owner fields are discarded. */
export function readOwnedTaskHistory(value: unknown): OwnedTaskHistory {
  const row = object(value), ids = new Set<string>();
  if (typeof row.configured !== 'boolean' || !Array.isArray(row.tasks) || row.tasks.length > 20) return fail();
  return { configured: row.configured, tasks: row.tasks.map(value => {
    const task = object(value);
    if (!validWorkflowTaskId(task.task_id) || ids.has(task.task_id)
      || !['admitted', 'running', 'succeeded', 'failed', 'cancelled', 'uncertain'].includes(task.status as string)) return fail();
    ids.add(task.task_id);
    if (task.parent_task_id != null && (!validWorkflowTaskId(task.parent_task_id) || task.parent_task_id === task.task_id)) return fail();
    const createdAt = timestamp(task.created_at), updatedAt = timestamp(task.updated_at);
    return { id: task.task_id, kind: text(task.kind, 80), status: task.status as RetainedTaskStatus, createdAt, updatedAt,
      summary: text(task.summary, 300), resultSummary: optional(task.result_summary, 1000), errorCategory: optional(task.error_category, 120),
      parentId: task.parent_task_id == null ? null : task.parent_task_id as string };
  }) };
}
