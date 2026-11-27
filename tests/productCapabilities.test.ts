import { describe, expect, it, vi } from 'vitest';
import {
  HttpCoCoClient,
  InMemoryAuthStore,
  MockCoCoClient,
} from '@coco/api-client';
import {
  SYNTHETIC_CONSOLE_TOKEN,
  SYNTHETIC_CONTROL_SESSION,
  SYNTHETIC_HTTPS_URL,
} from './fixtures/synthetic';
import { fixtureReplyAudio } from './fixtures/audio';

describe('Phase-2 CoCo App product capabilities', () => {
  it('supports workflows, memory, AI profiles, voice draft/WAV, presets, timeline, OTA & PKI in Mock mode', async () => {
    const mock = new MockCoCoClient();

    // 1. AI profiles
    const catalog = await mock.aiProfiles();
    expect(catalog.profiles.length).toBeGreaterThanOrEqual(2);
    const switched = await mock.selectAiProfile('reasoning-pro');
    expect(switched.active_profile_id).toBe('reasoning-pro');

    // 2. Companion memory CRUD
    const upserted = await mock.upsertMemory({
      key: 'tea_temp',
      category: 'preference',
      summary: 'Prefers warm oolong tea.',
      pinned: true,
    });
    expect(upserted.item.key).toBe('tea_temp');
    const list = await mock.memories({ query: 'oolong' });
    expect(list.items.some((m) => m.memory_id === upserted.item.memory_id)).toBe(true);
    const del = await mock.deleteMemory(upserted.item.memory_id);
    expect(del.deleted).toBe(true);

    // 3. Multi-step workflows launch -> continue -> cancel
    const reqId = '0123456789abcdef0123456789abcdef';
    const launch = await mock.launchWorkflow({
      goal: 'Check status and greet',
      steps: ['Read status', 'Show greeting'],
      request_id: reqId,
      max_model_calls: 6,
      model_profile_id: 'reasoning-pro',
      device_id: 'mock-coco-01',
    });
    if (launch.state === 'STOP_BYPASSED') throw new Error('Unexpected STOP receipt');
    const launched = launch.workflow;
    expect(launched.total_steps).toBe(2);
    expect(launched.automatic_replay).toBe(false);

    const continuation = await mock.continueWorkflow(launched.task.task_id, {
      goal: 'Check status and greet',
      steps: ['Show greeting'],
      request_id: 'fedcba9876543210fedcba9876543210',
      expected_revision: launched.revision,
    });
    if (continuation.state === 'STOP_BYPASSED') throw new Error('Unexpected STOP receipt');
    const continued = continuation.workflow;
    expect(continued.task.status).toBe('succeeded');

    // 4. PCM16 voice draft & validated WAV reply speech
    const pcm = new Uint8Array(3200);
    const draft = await mock.transcribePcm16Draft(pcm);
    expect(draft.mode).toBe('utterance');
    expect(draft.duration_ms).toBe(100);

    const wav = await mock.fetchReplySpeechWav('Hello CoCo', 'en-US');
    expect(wav.validRiffHeader).toBe(true);

    // 5. Coordinated safe interaction preset & unified timeline ack + OTA/PKI
    const devices = await mock.devices();
    const online = devices[0];
    const presetRes = await mock.runInteractionPreset('mock-coco-01', 'greet', {
      control_session_id: online.control_session_id!,
      connection_generation: online.connection_generation!,
    });
    expect(presetRes.actuates_tracks).toBe(false);
    expect(presetRes.degraded_face_only).toBe(true);

    const tlBefore = await mock.deviceTimeline({ unacknowledgedOnly: true });
    expect(tlBefore.unacknowledged_count).toBeGreaterThanOrEqual(1);
    const ackRes = await mock.acknowledgeTimeline([tlBefore.items[0].notification_id]);
    expect(ackRes.acknowledgment_grants_authority).toBe(false);

    const ota = await mock.deviceOtaReadiness('mock-coco-01', 'stable');
    expect(ota.auto_flash_enabled).toBe(false);
    expect(ota.device_update_authorized).toBe(false);

    const pki = await mock.devicePkiCertificates('mock-coco-01');
    expect(pki.certificates[0].status).toBe('active');

    // 6. Verified identity, workflow runtime/query, progressive ASR sessions, & Sentinel receipt sync
    const ident = await mock.operatorIdentity();
    expect(ident.mode).toBe('subject');
    expect(ident.credential_expires_at).toBeGreaterThan(0);

    const rt = await mock.workflowRuntime();
    expect(rt.policy.max_active).toBe(4);
    const qPage = await mock.queryWorkflows({ query: 'Check status' });
    expect(qPage.tasks.length).toBeGreaterThanOrEqual(1);

    const ds = await mock.openVoiceDraftSession();
    const partial = await mock.pushVoiceDraftChunk(ds.session_id, new Uint8Array(3200));
    expect(partial.mode).toBe('partial');
    const finalized = await mock.finalizeVoiceDraftSession(ds.session_id);
    expect(finalized.mode).toBe('utterance');

    const notices = await mock.sentinelNotifications();
    expect(notices.events.length).toBeGreaterThanOrEqual(1);
    const ruleKey = JSON.stringify([
      notices.events[0].device_id,
      notices.events[0].event_id,
      notices.events[0].occurrence_count,
      notices.events[0].status,
    ]);
    const synced = await mock.saveSentinelNoticeReceipts([ruleKey]);
    expect(synced.keys).toEqual([ruleKey]);
    expect(synced.acknowledgment_grants_authority).toBe(false);
  });

  it('wires exact HTTP contracts for workflows, voice PCM/WAV, interaction presets, and timeline', async () => {
    const riffWav = fixtureReplyAudio().audio;

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/chat')) {
        return new Response(
          JSON.stringify({
            conversation_id: 'conv-model-1',
            text: 'Profiled reply',
            tool_calls: [],
            ai_backend: 'openai_compatible',
            ai_profile_id: 'fast-mini',
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/workflows')) {
        return new Response(
          JSON.stringify({
            schema_version: 1,
            state: 'RUNNING',
            request_id: '22222222222222222222222222222222',
            task: { task_id: 'wf-live-1', status: 'running', summary: null, updated_at: 100 },
            model_calls: { used: 0, limit: 8, source: 'LIVE' },
            requested_profile_id: 'fast-mini',
            response_profile_id: null,
            conversation_id: 'workflow.wf-live-1',
            storage: 'PERSISTED',
            revision: 1,
            plan: { goal: 'Test', steps: [{ text: 'Step 1', status: 'doing' }] },
            completed_steps: 0,
            total_steps: 1,
            effects_confirmed: false,
            automatic_replay: false,
          }),
          { status: 202 },
        );
      }
      if (url.endsWith('/api/voice/transcribe')) {
        return new Response(
          JSON.stringify({
            schema_version: 1,
            mode: 'utterance',
            text: 'hello coco',
            language: 'en-US',
            generation: 2,
            received_bytes: 3200,
            duration_ms: 100,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/voice/speech')) {
        return new Response(riffWav, {
          status: 200,
          headers: {
            'Content-Type': 'audio/wav',
            'X-CoCo-Language': 'en-US',
            'X-CoCo-Voice-Generation': '3',
          },
        });
      }
      if (url.includes('/behavior/greet')) {
        return new Response(
          JSON.stringify({
            schema_version: 1,
            device_id: 'synth-coco-01',
            preset_id: 'greet',
            mode: 'SIMULATION',
            degraded_face_only: false,
            head_gesture_status: 'executed',
            head_gesture_skipped_reason: null,
            aborted_reason: null,
            steps: [],
            actuates_tracks: false,
            hardware_motion_verified: false,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const auth = new InMemoryAuthStore();
    auth.setToken('console', SYNTHETIC_CONSOLE_TOKEN);
    const client = new HttpCoCoClient({
      config: { baseUrl: SYNTHETIC_HTTPS_URL },
      auth,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    // Per-send model_profile_id + max_model_calls
    await client.chat('hi', 'synth-coco-01', undefined, {
      requestId: '11111111111111111111111111111111',
      modelProfileId: 'fast-mini',
      maxModelCalls: 3,
    });
    const chatBody = JSON.parse(fetchMock.mock.calls[0][1]?.body as string);
    expect(chatBody.model_profile_id).toBe('fast-mini');
    expect(chatBody.max_model_calls).toBe(3);

    // Workflow launch
    const wf = await client.launchWorkflow({
      goal: 'Test',
      steps: ['Step 1'],
      request_id: '22222222222222222222222222222222',
      max_model_calls: 8,
      model_profile_id: 'fast-mini',
    });
    expect(wf.state !== 'STOP_BYPASSED' && wf.workflow.task.task_id).toBe('wf-live-1');

    // Voice PCM16 draft
    const asr = await client.transcribePcm16Draft(new Uint8Array(3200));
    expect(asr.text).toBe('hello coco');
    const asrHeaders = fetchMock.mock.calls[2][1]?.headers as Headers;
    expect(asrHeaders.get('Content-Type')).toBe('audio/pcm;rate=16000;channels=1');

    // Validated WAV speech
    const speech = await client.fetchReplySpeechWav('hello coco', 'en-US');
    expect(speech.validRiffHeader).toBe(true);
    expect(speech.generation).toBe(3);

    // Safe interaction preset attaches X-CoCo-Control-* headers
    await client.runInteractionPreset('synth-coco-01', 'greet', {
      control_session_id: SYNTHETIC_CONTROL_SESSION,
      connection_generation: 9,
    });
    const presetHeaders = fetchMock.mock.calls[4][1]?.headers as Headers;
    expect(presetHeaders.get('X-CoCo-Control-Session')).toBe(SYNTHETIC_CONTROL_SESSION);
    expect(presetHeaders.get('X-CoCo-Control-Generation')).toBe('9');
  });
});
