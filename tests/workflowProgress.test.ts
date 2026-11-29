import { expect, it, vi } from 'vitest';
import { HttpCoCoClient, InMemoryAuthStore, MockCoCoClient } from '@coco/api-client';
import { parseExactJson, readWorkflowLaunch, readWorkflowSnapshot } from '@coco/protocol';
import { SYNTHETIC_CONSOLE_TOKEN, SYNTHETIC_HTTPS_URL } from './fixtures/synthetic';

const requestId = 'a'.repeat(32);
const snapshot = () => ({ schema_version: 1, task: { task_id: 'task-workflow-fixture', kind: 'workflow', status: 'running',
  summary: 'Observe', updated_at: 1, result_summary: 'Line one\nLine two', parent_task_id: null },
  conversation_id: 'workflow.task-workflow-fixture', storage: 'PERSISTED', revision: 2,
  plan: { goal: 'Observe', steps: [{ text: 'Read status', status: 'doing' }], note: '' },
  total_steps: 1, completed_steps: 0, effects_confirmed: false, automatic_replay: false,
  model_calls: { used: 2, limit: 8, source: 'LIVE' },
  tool_activity: { sequence: 2, tool: 'summarize_text', status: 'executed', step_index: 1, round_index: 1, source: 'LIVE' },
  model_usage: { provider_calls: 2, reported_calls: 1, prompt_tokens: 8, completion_tokens: 4, total_tokens: 12,
    overflow: false, coverage: 'PARTIAL', source: 'LIVE', scope: 'WORKFLOW_RESPONSES', accounting: 'PROVIDER_REPORTED' } });
const exact = (value: unknown) => parseExactJson(JSON.stringify(value));

it('decodes live observations and keeps partial/unknown/zero usage distinct', () => {
  const value = readWorkflowSnapshot(exact(snapshot()));
  expect(value.task.result_summary).toBe('Line one\nLine two');
  expect(value.tool_activity?.status).toBe('executed');
  expect(value.model_usage?.total_tokens).toBe(12);
  const zero = { ...snapshot().model_usage, reported_calls: 2, prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, coverage: 'COMPLETE' };
  expect(readWorkflowSnapshot(exact({ ...snapshot(), model_usage: zero })).model_usage?.total_tokens).toBe(0);
  expect(readWorkflowSnapshot(exact({ ...snapshot(), model_usage: undefined, tool_activity: undefined })).model_usage).toBeNull();
  for (const change of [{ total_tokens: 13 }, { reported_calls: 3 }, { coverage: 'COMPLETE' }]) {
    expect(() => readWorkflowSnapshot(exact({ ...snapshot(), model_usage: { ...snapshot().model_usage, ...change } }))).toThrow();
  }
  expect(() => readWorkflowSnapshot(exact({ ...snapshot(), tool_activity: { ...snapshot().tool_activity, sequence: 129 } }))).toThrow();
  expect(() => readWorkflowSnapshot(exact({ ...snapshot(), completed_steps: 1 }))).toThrow();
});

it('handles STOP without a fabricated task and correlates retained receipts to the original request', () => {
  expect(readWorkflowLaunch(exact({ schema_version: 1, state: 'STOP_BYPASSED', workflow_started: false }), requestId)).toEqual({ state: 'STOP_BYPASSED' });
  expect(readWorkflowLaunch(exact({ ...snapshot(), state: 'RETAINED', request_id: requestId }), requestId).state).toBe('RETAINED');
  expect(() => readWorkflowLaunch(exact({ ...snapshot(), state: 'RUNNING', request_id: 'b'.repeat(32) }), requestId)).toThrow();
});

it('resolves an unknown launch with a Console-only GET and rejects a late response after credential change', async () => {
  const auth = new InMemoryAuthStore(); auth.setToken('console', SYNTHETIC_CONSOLE_TOKEN);
  let respond!: (response: Response) => void;
  const fetchImpl = vi.fn((_url: string, _init?: RequestInit) => new Promise<Response>(resolve => { respond = resolve; }));
  const client = new HttpCoCoClient({ config: { baseUrl: SYNTHETIC_HTTPS_URL }, auth, fetchImpl: fetchImpl as unknown as typeof fetch });
  const pending = client.getWorkflowByRequest(requestId);
  expect(fetchImpl.mock.calls[0][0]).toBe(`${SYNTHETIC_HTTPS_URL}/api/workflows/requests/${requestId}`);
  const init = fetchImpl.mock.calls[0][1] as RequestInit;
  expect(init.method).toBeUndefined(); expect(init.credentials).toBe('omit');
  expect(new Headers(init.headers).get('Authorization')).toBe(`Bearer ${SYNTHETIC_CONSOLE_TOKEN}`);
  auth.clearAll();
  respond(new Response(JSON.stringify({ ...snapshot(), state: 'RETAINED', request_id: requestId })));
  await expect(pending).rejects.toThrow('scope changed');
});

it('has synthetic retained lookup and inherited step review without creating a second mock task', async () => {
  const client = new MockCoCoClient();
  const req = { goal: 'Observe', steps: ['First', 'Second', 'Third'], request_id: requestId, review_each_step: true };
  const first = await client.launchWorkflow(req), again = await client.launchWorkflow(req);
  if (first.state === 'STOP_BYPASSED' || again.state === 'STOP_BYPASSED') throw new Error('Unexpected STOP');
  expect(again.state).toBe('RETAINED'); expect(first.workflow.task.task_id).toBe(again.workflow.task.task_id);
  expect((await client.getWorkflowByRequest(requestId)).completed_steps).toBe(1);
  const child = await client.continueWorkflow(first.workflow.task.task_id, { ...req, steps: ['Second', 'Third'], request_id: 'b'.repeat(32), expected_revision: first.workflow.revision, review_each_step: false });
  if (child.state === 'STOP_BYPASSED') throw new Error('Unexpected STOP');
  expect(child.workflow.review_each_step).toBe(true); expect(child.workflow.completed_steps).toBe(1);
  expect(child.workflow.task.error_category).toBe('WORKFLOW_STEP_REVIEW_REQUIRED');
  await expect(client.launchWorkflow({ ...req, goal: 'Different intent' })).rejects.toMatchObject({ status: 409 });
});
