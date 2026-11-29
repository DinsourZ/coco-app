import { expect, it, vi } from 'vitest';
import { HttpCoCoClient, InMemoryAuthStore, MockCoCoClient } from '@coco/api-client';
import { SYNTHETIC_AUDIT_TOKEN, SYNTHETIC_CONSOLE_TOKEN, SYNTHETIC_HTTPS_URL } from './fixtures/synthetic';

const task = 'task-workflow-fixture';
const trace = () => ({ schema_version: 1, task_id: task, scope: 'RETAINED_AUDIT', storage: 'PERSISTENT', generated_at: 100,
  coverage: 'RETAINED_ONLY', coverage_reasons: [], truncated: false, steps: [{ step_id: 'step-' + 'a'.repeat(32),
    step_index: 1, round_index: 1, tool: 'write_project_file', category: 'approval',
    origin: { origin: 'CONSOLE', actor_role: 'console', actor_kind: 'CREDENTIAL', actor_fingerprint: 'sha256:0123456789abcdef',
      selected_device_id: null, bound_device_id: null, bound_generation: null, voice_trace_id: null },
    started_at: 90, finished_at: 91, status: 'pending_approval', reason_code: null, approval_id: 'approval-fixture',
    approval: { status: 'executed', decision: 'approved', decided_at: 95, requester_role: 'console',
      requester_fingerprint: 'sha256:0123456789abcdef', approver_role: 'approver', approver_fingerprint: 'sha256:fedcba9876543210' },
    raw_arguments: 'synthetic input deliberately excluded from the client projection',
  }] });

it('uses independent Audit access and reads later approval outcomes without execution or Console fallback', async () => {
  const auth = new InMemoryAuthStore(); auth.setToken('console', SYNTHETIC_CONSOLE_TOKEN);
  const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(trace())));
  const client = new HttpCoCoClient({ config: { baseUrl: SYNTHETIC_HTTPS_URL }, auth, fetchImpl: fetchImpl as unknown as typeof fetch });
  await expect(client.taskTrace(task)).rejects.toThrow('audit access token is not set');
  expect(fetchImpl).not.toHaveBeenCalled();
  auth.setToken('audit', SYNTHETIC_AUDIT_TOKEN);
  const result = await client.taskTrace(task);
  const [url, init] = fetchImpl.mock.calls[0];
  expect(url).toBe(`${SYNTHETIC_HTTPS_URL}/api/tools/task-trace/${task}`);
  expect(init?.method).toBeUndefined(); expect(init?.credentials).toBe('omit');
  expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${SYNTHETIC_AUDIT_TOKEN}`);
  expect(result.steps[0].status).toBe('pending_approval'); expect(result.steps[0].approval?.decision).toBe('approved');
  expect(result.steps[0].approval?.status).toBe('executed'); expect(JSON.stringify(result)).not.toContain('raw_arguments');
});

it('rejects unsafe task references and late records after the Audit credential changes', async () => {
  const auth = new InMemoryAuthStore(); auth.setToken('audit', SYNTHETIC_AUDIT_TOKEN);
  let respond!: (response: Response) => void;
  const fetchImpl = vi.fn(() => new Promise<Response>(resolve => { respond = resolve; }));
  const client = new HttpCoCoClient({ config: { baseUrl: SYNTHETIC_HTTPS_URL }, auth, fetchImpl });
  await expect(client.taskTrace('../another-task')).rejects.toThrow(); expect(fetchImpl).not.toHaveBeenCalled();
  const pending = client.taskTrace(task); auth.clearRole('audit');
  respond(new Response(JSON.stringify(trace())));
  await expect(pending).rejects.toThrow('scope changed'); expect(fetchImpl).toHaveBeenCalledOnce();
});

it('keeps unavailable storage and missing linked Mock evidence distinct from completed work', async () => {
  const mock = await new MockCoCoClient().taskTrace('wf-mock-001');
  expect(mock.coverage).toBe('INCOMPLETE'); expect(mock.coverage_reasons).toEqual(['NO_RETAINED_LINKED_EVIDENCE']);
  const auth = new InMemoryAuthStore(); auth.setToken('audit', SYNTHETIC_AUDIT_TOKEN);
  const client = new HttpCoCoClient({ config: { baseUrl: SYNTHETIC_HTTPS_URL }, auth,
    fetchImpl: vi.fn(async () => new Response('{}', { status: 503 })) });
  await expect(client.taskTrace(task)).rejects.toMatchObject({ status: 503 });
});
