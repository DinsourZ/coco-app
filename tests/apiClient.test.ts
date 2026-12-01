import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  HttpCoCoClient,
  InMemoryAuthStore,
  isDefiniteWorkflowRejection,
  operatorErrorMessage,
} from '@coco/api-client';
import {
  SYNTHETIC_APPROVER_TOKEN,
  SYNTHETIC_CONSOLE_TOKEN,
  SYNTHETIC_CONTROL_SESSION,
  SYNTHETIC_DEVICE_ONLINE,
  SYNTHETIC_HEALTH,
  SYNTHETIC_HTTPS_URL,
} from './fixtures/synthetic';

describe('HttpCoCoClient backend contract', () => {
  it('calls GET /health without auth header and omits credentials', async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify(SYNTHETIC_HEALTH), { status: 200 }),
    );
    const auth = new InMemoryAuthStore();
    const client = new HttpCoCoClient({
      config: { baseUrl: SYNTHETIC_HTTPS_URL },
      auth,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const health = await client.health();
    expect(health.version).toBe('0.1.0-test');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${SYNTHETIC_HTTPS_URL}/health`);
    expect(init.credentials).toBe('omit');
  });

  it('sends real /api/chat payload with console Bearer token and request_id', async () => {
    const reqId = 'abcdef0123456789abcdef0123456789';
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            conversation_id: 'conv-01',
            text: 'Synthetic reply',
            tool_calls: [],
            ai_backend: 'openai_compatible',
          }),
          { status: 200 },
        ),
    );
    const auth = new InMemoryAuthStore();
    auth.setToken('console', SYNTHETIC_CONSOLE_TOKEN);
    const client = new HttpCoCoClient({
      config: { baseUrl: SYNTHETIC_HTTPS_URL },
      auth,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const resp = await client.chat('hello', 'synth-coco-01', 'conv-01', { requestId: reqId });
    expect(resp.text).toBe('Synthetic reply');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${SYNTHETIC_HTTPS_URL}/api/chat`);
    expect((init.headers as Headers).get('Authorization')).toBe(
      `Bearer ${SYNTHETIC_CONSOLE_TOKEN}`,
    );
    expect(JSON.parse(init.body as string)).toEqual({
      text: 'hello',
      device_id: 'synth-coco-01',
      request_id: reqId,
      conversation_id: 'conv-01',
      remember: true,
    });
  });

  it('issues emergencyStop WITHOUT control context preconditions and never fakes failure as success', async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(
          JSON.stringify({ sent: { id: 'cmd-stop-1', action: 'motion.stop' } }),
          { status: 200 },
        ),
    );
    const auth = new InMemoryAuthStore();
    auth.setToken('console', SYNTHETIC_CONSOLE_TOKEN);
    const client = new HttpCoCoClient({
      config: { baseUrl: SYNTHETIC_HTTPS_URL },
      auth,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const res = await client.emergencyStop('synth-coco-01');
    expect(res.sent.action).toBe('motion.stop');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${SYNTHETIC_HTTPS_URL}/api/devices/synth-coco-01/motion/stop`);
    const headers = init.headers as Headers;
    expect(headers.get('X-CoCo-Control-Session')).toBeNull();
    expect(headers.get('X-CoCo-Control-Generation')).toBeNull();
  });

  it('attaches X-CoCo-Control-* headers on ordinary device commands', async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ sent: {} }), { status: 200 }),
    );
    const auth = new InMemoryAuthStore();
    auth.setToken('console', SYNTHETIC_CONSOLE_TOKEN);
    const client = new HttpCoCoClient({
      config: { baseUrl: SYNTHETIC_HTTPS_URL },
      auth,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await client.beep('synth-coco-01', {
      control_session_id: SYNTHETIC_CONTROL_SESSION,
      connection_generation: 7,
    });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Headers;
    expect(headers.get('X-CoCo-Control-Session')).toBe(SYNTHETIC_CONTROL_SESSION);
    expect(headers.get('X-CoCo-Control-Generation')).toBe('7');
  });

  it('enforces role separation for approver endpoints and normalizes device display', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/api/devices')) {
        return new Response(
          JSON.stringify([
            SYNTHETIC_DEVICE_ONLINE,
            { ...SYNTHETIC_DEVICE_ONLINE, device_id: 'synth-coco-02', online: false },
          ]),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    const auth = new InMemoryAuthStore();
    auth.setToken('console', SYNTHETIC_CONSOLE_TOKEN);
    const client = new HttpCoCoClient({
      config: { baseUrl: SYNTHETIC_HTTPS_URL },
      auth,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const list = await client.devices();
    expect(list[0].display?.visible).toBe('normal');
    // Offline device display must be cleared to null
    expect(list[1].display).toBeNull();

    // Approver endpoint must fail closed without approver token
    await expect(client.approvals()).rejects.toThrow('approver access token is not set');
    auth.setToken('approver', SYNTHETIC_APPROVER_TOKEN);
    expect(await client.approvals()).toEqual([]);
  });

  it('maps structured backend errors into operator-safe messages', () => {
    expect(operatorErrorMessage(new ApiError(401, 'raw'))).toMatch(/Access denied/);
    expect(operatorErrorMessage(new ApiError(409, 'raw', 'CONTROL_CONTEXT_STALE'))).toMatch(
      /Device connection changed/,
    );
    expect(operatorErrorMessage(new ApiError(404, 'raw', 'CHAT_DEVICE_OFFLINE'))).toMatch(
      /target device is offline/,
    );
    expect(operatorErrorMessage(new ApiError(409, 'raw', 'WORKFLOW_BUSY'))).toMatch(
      /Workflow capacity is full/,
    );
    expect(operatorErrorMessage(new ApiError(409, 'raw', 'WORKFLOW_REVIEW_REQUIRED'))).toMatch(
      /explicitly skip it before continuing/,
    );
    expect(operatorErrorMessage(new ApiError(503, 'raw', 'WORKFLOW_SHUTTING_DOWN'))).toMatch(
      /Workflow service is shutting down/,
    );
    expect(operatorErrorMessage(new ApiError(409, 'raw', 'OTA_DEVICE_CHANGED'))).toMatch(
      /Device connection or build profile changed during observation/,
    );
    expect(operatorErrorMessage(new ApiError(400, 'raw', 'OTA_INVALID_CHANNEL'))).toMatch(
      /Unsupported OTA release channel/,
    );
  });

  it('distinguishes pre-admission workflow rejections from uncertain outcomes', () => {
    expect(isDefiniteWorkflowRejection(new ApiError(409, 'busy', 'WORKFLOW_BUSY'))).toBe(true);
    expect(isDefiniteWorkflowRejection(new ApiError(503, 'down', 'WORKFLOW_SHUTTING_DOWN'))).toBe(true);
    expect(isDefiniteWorkflowRejection(new ApiError(409, 'review', 'WORKFLOW_REVIEW_REQUIRED'))).toBe(true);
    expect(isDefiniteWorkflowRejection(new ApiError(409, 'target', 'WORKFLOW_TARGET_REQUIRED'))).toBe(true);
    expect(isDefiniteWorkflowRejection(new ApiError(422, 'invalid'))).toBe(true);

    // Uncertain outcomes must still require request inspection before retry.
    expect(isDefiniteWorkflowRejection(new ApiError(409, 'dup', 'WORKFLOW_REQUEST_CONFLICT'))).toBe(false);
    expect(isDefiniteWorkflowRejection(new ApiError(409, 'changed', 'WORKFLOW_CHANGED'))).toBe(false);
    expect(isDefiniteWorkflowRejection(new ApiError(502, 'bad gateway'))).toBe(false);
    expect(isDefiniteWorkflowRejection(new TypeError('network down'))).toBe(false);
  });

  it('maps OTA catalog transaction, voice reset, readiness busy, and credential rate-limit codes safely', () => {
    expect(operatorErrorMessage(new ApiError(404, 'missing /srv/ota.db', 'OTA_RELEASE_NOT_FOUND'))).toContain(
      'not registered in the catalog',
    );
    expect(operatorErrorMessage(new ApiError(400, 'bad sig', 'OTA_SIGNATURE_REJECTED'))).toContain(
      'signature verification failed',
    );
    expect(operatorErrorMessage(new ApiError(409, 'floor 2 > 1', 'OTA_CHANNEL_ROLLBACK_REFUSED'))).toContain(
      'anti-rollback floor',
    );
    expect(operatorErrorMessage(new ApiError(409, 'withdrawn', 'OTA_RELEASE_WITHDRAWN'))).toContain(
      'Withdrawn OTA releases',
    );
    expect(operatorErrorMessage(new ApiError(409, 'conv changed', 'VOICE_CONVERSATION_CHANGED'))).toContain(
      'Voice conversation changed',
    );
    expect(operatorErrorMessage(new ApiError(429, 'rate limit', 'CREDENTIAL_RATE_LIMITED'))).toContain(
      'Device credential mutations are rate-limited',
    );
    expect(operatorErrorMessage(new ApiError(503, 'busy /var/coco/ota.sqlite3', 'OTA_WRITE_BUSY'))).toBe(
      'OTA catalog capacity is busy; retry shortly.',
    );
    expect(operatorErrorMessage(new ApiError(503, 'cfg changed', 'OTA_CONFIG_CHANGED'))).toContain(
      'OTA catalog configuration changed',
    );
    expect(operatorErrorMessage(new ApiError(503, 'busy', 'OPERATIONS_READ_BUSY'))).toBe(
      'Operations readiness aggregation is busy; retry shortly.',
    );
    expect(operatorErrorMessage(new ApiError(507, 'full', 'OTA_CATALOG_FULL'))).toContain(
      'catalog capacity reached',
    );
    expect(operatorErrorMessage(new ApiError(409, 'no cap', 'SPEAKER_VOLUME_UNAVAILABLE'))).toContain(
      'speaker_volume_v1',
    );
  });

  it('validates session-bound speaker volume status and control across Mock and HTTP clients', async () => {
    const { MockCoCoClient } = await import('@coco/api-client');
    const mock = new MockCoCoClient();
    const initial = await mock.deviceSpeakerStatus('mock-coco-01');
    expect(initial).toEqual({
      device_id: 'mock-coco-01',
      supported: true,
      level: 60,
      freshness: 'CURRENT',
      report_age_s: 0.5,
    });
    await mock.setDeviceSpeakerVolume('mock-coco-01', 30);
    expect((await mock.deviceSpeakerStatus('mock-coco-01')).level).toBe(30);
    await expect(mock.setDeviceSpeakerVolume('mock-coco-01', 105)).rejects.toThrow(/0\.\.100/);

    const auth = new InMemoryAuthStore();
    auth.setToken('console', SYNTHETIC_CONSOLE_TOKEN);
    const seen: Array<{ path: string; method: string; session: string | null; gen: string | null; body: string | null }> = [];
    let staleWithLevel = false;

    const client = new HttpCoCoClient({
      config: { baseUrl: SYNTHETIC_HTTPS_URL },
      auth,
      fetchImpl: async (input, init) => {
        const u = new URL(String(input));
        const h = new Headers(init?.headers);
        seen.push({
          path: u.pathname,
          method: init?.method ?? 'GET',
          session: h.get('X-CoCo-Control-Session'),
          gen: h.get('X-CoCo-Control-Generation'),
          body: typeof init?.body === 'string' ? init.body : null,
        });
        if (u.pathname.endsWith('/speaker')) {
          return new Response(
            JSON.stringify({
              device_id: 'coco-01',
              supported: true,
              level: staleWithLevel ? 50 : 85,
              freshness: staleWithLevel ? 'STALE' : 'CURRENT',
              report_age_s: 1.0,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ sent: { action: 'audio.volume', args: { level: 85 } } }), {
          status: 202,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    const st = await client.deviceSpeakerStatus('coco-01');
    expect(st.level).toBe(85);
    expect(st.freshness).toBe('CURRENT');

    await client.setDeviceSpeakerVolume('coco-01', 85, {
      control_session_id: 'b'.repeat(32),
      connection_generation: 4,
    });
    expect(seen[1]).toEqual({
      path: '/api/devices/coco-01/speaker/volume',
      method: 'POST',
      session: 'b'.repeat(32),
      gen: '4',
      body: JSON.stringify({ level: 85 }),
    });

    staleWithLevel = true;
    await expect(client.deviceSpeakerStatus('coco-01')).rejects.toThrow(/Invalid speaker level/);
  });

  it('validates 5-step device onboarding discovery and board inventory across Mock and HTTP clients', async () => {
    const { MockCoCoClient } = await import('@coco/api-client');
    const mock = new MockCoCoClient();
    const mockSnap = await mock.deviceOnboarding('mock-coco-01');
    expect(mockSnap.software_state).toBe('DISCOVERED');
    expect(mockSnap.discovery.inventory?.chip_target).toBe('esp32s3');
    expect(mockSnap.steps).toHaveLength(5);
    expect(mockSnap.grants_control_authority).toBe(false);

    await expect(mock.deviceOnboarding('unknown-unit-99')).rejects.toMatchObject({
      status: 404,
      errorCode: 'DEVICE_NOT_REGISTERED',
    });
    expect(operatorErrorMessage(new ApiError(404, 'missing', 'DEVICE_NOT_REGISTERED'))).toContain(
      'one-time pairing',
    );

    const auth = new InMemoryAuthStore();
    auth.setToken('console', SYNTHETIC_CONSOLE_TOKEN);
    let tamperAuthority = false;
    const http = new HttpCoCoClient({
      config: { baseUrl: SYNTHETIC_HTTPS_URL },
      auth,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            ...mockSnap,
            device_id: 'coco-01',
            grants_control_authority: tamperAuthority,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });

    const liveSnap = await http.deviceOnboarding('coco-01');
    expect(liveSnap.device_id).toBe('coco-01');
    expect(liveSnap.discovery.inventory?.flash_detected_bytes).toBe(16_777_216);

    tamperAuthority = true;
    await expect(http.deviceOnboarding('coco-01')).rejects.toThrow(/Invalid device onboarding snapshot/);
  });
});
