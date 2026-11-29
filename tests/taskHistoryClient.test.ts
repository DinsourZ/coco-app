import { expect, it, vi } from 'vitest';
import { HttpCoCoClient, InMemoryAuthStore } from '@coco/api-client';
import { parseExactJson, readOwnedTaskHistory } from '@coco/protocol';
import { SYNTHETIC_HTTPS_URL, SYNTHETIC_CONSOLE_TOKEN } from './fixtures/synthetic';
const row = { task_id: 'task-fixture', kind: 'chat', status: 'uncertain', created_at: 100, updated_at: 110,
  summary: 'Synthetic request', result_summary: null, error_category: 'INTERRUPTED', parent_task_id: null,
  owner_fingerprint: 'synthetic-owner-not-for-client-state' };
const document = () => ({ configured: true, tasks: [row] });
const setup = (fetchImpl: typeof fetch) => {
  const auth = new InMemoryAuthStore(); auth.setToken('console', SYNTHETIC_CONSOLE_TOKEN);
  return { auth, client: new HttpCoCoClient({ auth, config: { baseUrl: SYNTHETIC_HTTPS_URL }, fetchImpl }) };
};
it('reads only owner-scoped task history without retaining private owner metadata', async () => {
  const fetcher = vi.fn(async () => new Response(JSON.stringify(document())));
  const { client } = setup(fetcher), history = await client.ownedTaskHistory();
  expect(history.tasks[0].status).toBe('uncertain');
  expect(JSON.stringify(history)).not.toContain(row.owner_fingerprint);
  const [url, request] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe(`${SYNTHETIC_HTTPS_URL}/api/operations/tasks?mine=true&limit=20`);
  expect(request.body).toBeUndefined(); expect(request.credentials).toBe('omit');
  expect((request.headers as Headers).get('Authorization')).toBe(`Bearer ${SYNTHETIC_CONSOLE_TOKEN}`);
});
it('rejects late task data after Console A→B→A without retrying', async () => {
  let respond!: (response: Response) => void;
  const fetcher = vi.fn(() => new Promise<Response>(resolve => { respond = resolve; }));
  const { auth, client } = setup(fetcher), work = client.ownedTaskHistory();
  auth.setToken('console', 'synthetic-replacement'); auth.setToken('console', SYNTHETIC_CONSOLE_TOKEN);
  respond(new Response(JSON.stringify(document())));
  await expect(work).rejects.toThrow('scope changed'); expect(fetcher).toHaveBeenCalledOnce();
});
it('rejects oversized, duplicated and cyclic task records rather than reporting empty success', () => {
  expect(readOwnedTaskHistory(parseExactJson(JSON.stringify(document()))).tasks[0].createdAt).toBe(100);
  for (const tasks of [Array(21).fill(row), [row, row], [{ ...row, parent_task_id: row.task_id }]]) {
    expect(() => readOwnedTaskHistory({ configured: true, tasks })).toThrow();
  }
});
