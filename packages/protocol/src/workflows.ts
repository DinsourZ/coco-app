// CoCo OS workflow wire contract, adapted for the existing native exact JSON reader.
import type { WorkflowLaunchReceipt, WorkflowRecentList, WorkflowSnapshot } from './types';

const fail = (): never => { throw new Error('Invalid workflow response'); };
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : fail();
export const validWorkflowTaskId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9._-]{1,128}$/.exec(value)?.[0] === value;
const text = (value: unknown, max: number, multiline = false): string =>
  typeof value === 'string' && Array.from(value).length <= max
    && !(multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ud800-\udfff]/u : /[\u0000-\u001f\u007f\ud800-\udfff]/u).test(value) ? value : fail();
const integer = (value: unknown, min: number, max: number): number =>
  typeof value === 'bigint' && value >= BigInt(min) && value <= BigInt(max) ? Number(value) : fail();
const time = (value: unknown): number => {
  const stamp = typeof value === 'bigint' ? Number(value) : value;
  return typeof stamp === 'number' && Number.isFinite(stamp) && stamp >= 0 && stamp <= 253402300799 ? stamp : fail();
};
const nullable = <T,>(value: unknown, read: (item: unknown) => T): T | null => value == null ? null : read(value);
const status = (value: unknown): string =>
  typeof value === 'string' && ['admitted', 'running', 'succeeded', 'failed', 'cancelled', 'uncertain'].includes(value) ? value : fail();
const source = (value: unknown): 'LIVE' | 'CHECKPOINT' => value === 'LIVE' || value === 'CHECKPOINT' ? value : fail();
const profile = (value: unknown): string =>
  typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,31}$/.exec(value)?.[0] === value ? value : fail();

export function readWorkflowSnapshot(value: unknown, expectedId?: string): WorkflowSnapshot {
  const row = object(value), task = object(row.task);
  if (row.schema_version !== 1n || !validWorkflowTaskId(task.task_id) || (expectedId && task.task_id !== expectedId)
    || (task.kind !== undefined && task.kind !== 'workflow') || row.conversation_id !== `workflow.${task.task_id}`
    || row.effects_confirmed !== false || row.automatic_replay !== false
    || !['PERSISTED', 'PROCESS_LOCAL'].includes(row.storage as string)) return fail();
  const parent = nullable(task.parent_task_id, value => validWorkflowTaskId(value) && value !== task.task_id ? value : fail());
  const revision = integer(row.revision, 0, 2147483647);
  let plan: WorkflowSnapshot['plan'] = null;
  if (row.plan !== null) {
    const saved = object(row.plan);
    if (!Array.isArray(saved.steps) || saved.steps.length < 1 || saved.steps.length > 8 || revision < 1) return fail();
    const steps = saved.steps.map(value => {
      const step = object(value), content = text(step.text, 180);
      if (!content.trim() || !['todo', 'doing', 'done'].includes(step.status as string)) return fail();
      return { text: content, status: step.status as 'todo' | 'doing' | 'done' };
    });
    const goal = text(saved.goal, 200);
    if (!goal.trim() || steps.filter(item => item.status === 'doing').length > 1) return fail();
    plan = { goal, steps, note: text(saved.note ?? '', 500) };
  }
  const total = plan?.steps.length ?? 0, completed = plan?.steps.filter(step => step.status === 'done').length ?? 0;
  if (row.total_steps !== BigInt(total) || row.completed_steps !== BigInt(completed)) return fail();
  let calls: WorkflowSnapshot['model_calls'] = null;
  if (row.model_calls != null) {
    const value = object(row.model_calls), limit = integer(value.limit, 1, 32);
    calls = { used: integer(value.used, 0, limit), limit, source: source(value.source) };
  }
  let activity: WorkflowSnapshot['tool_activity'] = null;
  if (row.tool_activity != null) {
    const value = object(row.tool_activity);
    if (typeof value.tool !== 'string' || /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.exec(value.tool)?.[0] !== value.tool
      || !['requested', 'executed', 'sent', 'pending_approval', 'blocked', 'failed'].includes(value.status as string)) return fail();
    activity = { sequence: integer(value.sequence, 1, 128), tool: value.tool, status: value.status as NonNullable<WorkflowSnapshot['tool_activity']>['status'],
      step_index: integer(value.step_index, 1, 64), round_index: integer(value.round_index, 0, 4), source: source(value.source) };
  }
  let usage: WorkflowSnapshot['model_usage'] = null;
  if (row.model_usage != null) {
    const value = object(row.model_usage), responses = integer(value.provider_calls, 0, 32);
    const reported = integer(value.reported_calls, 0, responses);
    const counts = ['prompt_tokens', 'completion_tokens', 'total_tokens'].map(key =>
      reported === 0 ? (value[key] === null ? null : fail()) : integer(value[key], 0, reported * 2147483647));
    const coverage = reported === 0 ? 'UNAVAILABLE' : reported === responses ? 'COMPLETE' : 'PARTIAL';
    if (value.scope !== 'WORKFLOW_RESPONSES' || value.accounting !== 'PROVIDER_REPORTED' || value.overflow !== false
      || value.coverage !== coverage || (calls && responses > calls.used)
      || (reported > 0 && counts[0]! + counts[1]! !== counts[2])) return fail();
    usage = { provider_calls: responses, reported_calls: reported, prompt_tokens: counts[0], completion_tokens: counts[1], total_tokens: counts[2],
      overflow: false, coverage, scope: 'WORKFLOW_RESPONSES', accounting: 'PROVIDER_REPORTED', source: source(value.source) };
  }
  if (row.review_each_step !== undefined && typeof row.review_each_step !== 'boolean') return fail();
  return { schema_version: 1, task: { task_id: task.task_id, status: status(task.status), summary: nullable(task.summary, value => text(value, 300)),
    updated_at: time(task.updated_at), result_summary: nullable(task.result_summary, value => text(value, 1000, true)),
    error_category: nullable(task.error_category, value => text(value, 120)), parent_task_id: parent },
    conversation_id: row.conversation_id as string, storage: row.storage as WorkflowSnapshot['storage'], revision, plan,
    total_steps: total, completed_steps: completed, effects_confirmed: false, automatic_replay: false,
    requested_profile_id: nullable(row.requested_profile_id, profile), response_profile_id: nullable(row.response_profile_id, profile),
    model_calls: calls, model_usage: usage, tool_activity: activity, review_each_step: row.review_each_step === true };
}

export function readWorkflowLaunch(value: unknown, requestId: string): WorkflowLaunchReceipt {
  const row = object(value);
  if (row.schema_version === 1n && row.state === 'STOP_BYPASSED' && row.workflow_started === false) return { state: 'STOP_BYPASSED' };
  if (!['RUNNING', 'RETAINED'].includes(row.state as string) || row.request_id !== requestId) return fail();
  return { state: row.state as 'RUNNING' | 'RETAINED', workflow: readWorkflowSnapshot(row) };
}

export function readWorkflowCancellation(value: unknown, taskId: string): WorkflowSnapshot {
  const row = object(value);
  if (!((row.state === 'CANCEL_REQUESTED' && row.cancellation_requested === true)
    || (row.state === 'NOT_RUNNING_LOCALLY' && row.cancellation_requested === false))) return fail();
  return { ...readWorkflowSnapshot(row, taskId), state: row.state as string, cancellation_requested: row.cancellation_requested as boolean };
}

export function readRecentWorkflows(value: unknown): WorkflowRecentList {
  const row = object(value), ids = new Set<string>();
  if (row.schema_version !== 1n || row.scope !== 'CURRENT_OWNER_RECENT' || !Array.isArray(row.tasks) || row.tasks.length > 20) return fail();
  return { schema_version: 1, scope: 'CURRENT_OWNER_RECENT', tasks: row.tasks.map(value => {
    const task = object(value);
    if (!validWorkflowTaskId(task.task_id) || ids.has(task.task_id)) return fail();
    ids.add(task.task_id);
    return { task_id: task.task_id, status: status(task.status), summary: nullable(task.summary, value => text(value, 300)), updated_at: time(task.updated_at) };
  }) };
}
