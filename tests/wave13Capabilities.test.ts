import { describe, expect, it } from 'vitest';
import {
  ChatStreamError,
  readModelContextBudget,
  readPersonalitySnapshot,
  readTaskInteraction,
  type InteractionEvent,
} from '@coco/protocol';
import {
  HttpCoCoClient,
  InMemoryAuthStore,
  MockCoCoClient,
} from '@coco/api-client';

function sseEvent(
  sequence: number,
  type: string,
  payload: Record<string, unknown>,
  requestId = 'a'.repeat(32),
  taskId: string | null = 'task-stream-001',
  round = type === 'interaction.started' ? 0 : 1,
): string {
  return (
    'data: ' +
    JSON.stringify({
      schema_version: 1,
      type,
      request_id: requestId,
      conversation_id: 'conv-stream',
      task_id: taskId,
      sequence,
      timestamp: 1900000000,
      round,
      payload,
    }) +
    '\n\n'
  );
}

function streamResponse(body: string, status = 200): Response {
  const bytes = new TextEncoder().encode(body);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.subarray(0, Math.floor(bytes.length / 2)));
      controller.enqueue(bytes.subarray(Math.floor(bytes.length / 2)));
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

describe('Wave 13 capabilities: Persona, Model Budgets/Purposes, SSE Stream & Durable Interaction', () => {
  it('validates scoped persona snapshots (including bigint JSON tokens) and rejects authority escalation', () => {
    const valid = readPersonalitySnapshot({
      schema_version: 1n,
      state: 'SAVED',
      preferences: {
        name: 'CoCo',
        description: '温和、准确。',
        style: 'concise',
        language: 'zh-CN',
        voice_profile: 'matcha-zh-1',
        expression: 'restrained',
        verbosity: 'brief',
      },
      memory_id: 'mem_persona_0001',
      expires_at: 1900086400n,
      grants_control_authority: false,
      changes_voice_configuration: false,
    });
    expect(valid.state).toBe('SAVED');
    expect(valid.preferences.style).toBe('concise');

    expect(() =>
      readPersonalitySnapshot({
        ...valid,
        grants_control_authority: true,
      }),
    ).toThrow('Personality preferences unavailable');

    expect(() =>
      readPersonalitySnapshot({
        ...valid,
        preferences: { ...valid.preferences, name: 'CoCo\nInjected' },
      }),
    ).toThrow('Personality preferences unavailable');
  });

  it('reads & saves persona preferences over HttpCoCoClient and MockCoCoClient', async () => {
    const mock = new MockCoCoClient();
    const initial = await mock.personality();
    expect(initial.state).toBe('DEFAULT');
    expect(initial.grants_control_authority).toBe(false);

    const saved = await mock.savePersonality({
      ...initial.preferences,
      name: 'CoCoBuddy',
      style: 'formal',
      verbosity: 'detailed',
    });
    expect(saved.state).toBe('SAVED');
    expect(saved.preferences.name).toBe('CoCoBuddy');

    const auth = new InMemoryAuthStore();
    auth.setToken('console', 'synthetic-console-token');
    let seenBody: Record<string, unknown> | null = null;
    const http = new HttpCoCoClient({
      config: { baseUrl: 'https://coco.example.invalid' },
      auth,
      fetchImpl: async (input, init) => {
        expect(String(input)).toBe('https://coco.example.invalid/api/memory/personality');
        expect(init?.method).toBe('PUT');
        seenBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            schema_version: 1,
            state: 'SAVED',
            preferences: (seenBody as { preferences: unknown }).preferences,
            memory_id: 'mem_live_persona_01',
            expires_at: 1900086400,
            grants_control_authority: false,
            changes_voice_configuration: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const liveSaved = await http.savePersonality(saved.preferences, 14);
    expect(liveSaved.memory_id).toBe('mem_live_persona_01');
    expect(seenBody).toMatchObject({ retention_days: 14 });
  });

  it('normalizes model context budgets, runtime limits, and purpose routing', async () => {
    expect(
      readModelContextBudget({
        input_byte_limit: 57344n,
        estimated_input_token_limit: 28672n,
        reserved_output_tokens: 4096n,
        context_window_tokens: 32768n,
        window_source: 'DECLARED',
        estimation: 'UTF8_BYTES_DIV_2',
        token_counts_exact: false,
        guarantees_provider_fit: false,
      })?.estimated_input_token_limit,
    ).toBe(28672);

    // Mismatched estimated_input_token_limit is rejected
    expect(
      readModelContextBudget({
        input_byte_limit: 57344,
        estimated_input_token_limit: 100,
        reserved_output_tokens: 4096,
        context_window_tokens: 32768,
        window_source: 'DECLARED',
        estimation: 'UTF8_BYTES_DIV_2',
        token_counts_exact: false,
        guarantees_provider_fit: false,
      }),
    ).toBeNull();

    const mock = new MockCoCoClient();
    const cat = await mock.aiProfiles();
    expect(cat.purpose_profiles?.DEEP_REASONING).toBe('reasoning-pro');
    expect(cat.runtime_limits?.retry_policy).toBe('NO_AUTOMATIC_RETRY');
    expect(cat.profiles[0]?.context_budget?.estimation).toBe('UTF8_BYTES_DIV_2');

    const routed = await mock.chat('Analyze sensor drift', undefined, undefined, {
      modelPurpose: 'DEEP_REASONING',
    });
    expect(routed.ai_profile_id).toBe('reasoning-pro');
    expect(routed.ai_routing_reason).toBe('PURPOSE_PROFILE');
  });

  it('streams native SSE chat deltas, handles synchronous JSON STOP fallback, and retains taskId on mid-stream failure', async () => {
    const auth = new InMemoryAuthStore();
    auth.setToken('console', 'synthetic-stream-token');
    const reqId = 'b'.repeat(32);
    const events: InteractionEvent[] = [];

    const http = new HttpCoCoClient({
      config: { baseUrl: 'https://coco.example.invalid' },
      auth,
      fetchImpl: async (_input, init) => {
        const headers = new Headers(init?.headers);
        expect(headers.get('Accept')).toBe('text/event-stream');
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        if (body.text === 'stop') {
          return new Response(
            JSON.stringify({
              conversation_id: 'conv-stream',
              text: 'Stopped immediately.',
              tool_calls: [],
              ai_backend: 'fallback_parser',
              history_status: 'bypassed',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (body.text === 'fail-mid-stream') {
          return streamResponse(
            sseEvent(1, 'interaction.started', { mode: 'NEGOTIATING' }, reqId, 'task-interrupted-99') +
              sseEvent(2, 'response.started', { mode: 'NATIVE' }, reqId, 'task-interrupted-99') +
              sseEvent(3, 'response.delta', { text: 'Partial prefix' }, reqId, 'task-interrupted-99') +
              sseEvent(
                4,
                'interaction.failed',
                { code: 'AI_RESPONSE_INCOMPLETE', status_code: 502 },
                reqId,
                'task-interrupted-99',
              ),
          );
        }
        return streamResponse(
          sseEvent(1, 'interaction.started', { mode: 'NEGOTIATING' }, reqId) +
            sseEvent(2, 'response.started', { mode: 'NATIVE' }, reqId) +
            sseEvent(3, 'response.delta', { text: 'Hello ' }, reqId) +
            sseEvent(4, 'response.delta', { text: 'CoCo!' }, reqId) +
            sseEvent(
              5,
              'response.completed',
              {
                response: {
                  conversation_id: 'conv-stream',
                  text: 'Hello CoCo!',
                  tool_calls: [],
                  ai_backend: 'openai_compatible',
                  ai_profile_id: 'default-local',
                  ai_routing_reason: 'PURPOSE_PROFILE',
                  task_id: 'task-stream-001',
                },
              },
              reqId,
            ),
        );
      },
    });

    const completed = await http.streamChat(
      'Greet',
      undefined,
      'conv-stream',
      (ev) => events.push(ev),
      { requestId: reqId, modelPurpose: 'FAST_CHAT' },
    );
    expect(completed.text).toBe('Hello CoCo!');
    expect(completed.task_id).toBe('task-stream-001');
    expect(
      events
        .filter((e) => e.type === 'response.delta')
        .map((e) => e.payload.text)
        .join(''),
    ).toBe('Hello CoCo!');

    // Synchronous JSON STOP fallback
    const stopRes = await http.streamChat('stop', 'coco-01', 'conv-stream', () => {}, {
      requestId: 'c'.repeat(32),
    });
    expect(stopRes.history_status).toBe('bypassed');

    // Mid-stream failure retains taskId on ChatStreamError
    let caught: unknown = null;
    try {
      await http.streamChat('fail-mid-stream', undefined, 'conv-stream', () => {}, {
        requestId: reqId,
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ChatStreamError);
    expect((caught as ChatStreamError).taskId).toBe('task-interrupted-99');
    expect((caught as ChatStreamError).code).toBe('AI_RESPONSE_INCOMPLETE');
  });

  it('validates durable task/approval interactions and real backend deviceVoiceHealth server turns', async () => {
    const obs = readTaskInteraction(
      {
        schema_version: 1n,
        scope: 'CURRENT_OWNER_RETAINED',
        task_id: 'task-voice-001',
        request_status: 'succeeded',
        interaction_state: 'WAITING_APPROVAL',
        generated_at: 1900000000n,
        task_storage: 'PERSISTED',
        approval_storage: 'PERSISTED',
        interaction_id: 'a'.repeat(32),
        conversation_id: 'conv-voice-01',
        correlation: 'COMPLETE',
        has_more: false,
        approvals: [
          {
            approval_id: 'ap-voice-01',
            tool: 'write_project_file',
            status: 'pending',
            decision: 'PENDING',
            execution: 'WAITING_APPROVAL',
            created_at: 1900000000n,
            expires_at: 1900000300n,
            decided_at: null,
            step_id: 'step-' + 'f'.repeat(32),
            step_index: 1n,
            round_index: 1n,
            interaction_id: 'a'.repeat(32),
            conversation_id: 'conv-voice-01',
            result_summary: null,
            withdrawable: false,
          },
        ],
        effects_confirmed: false,
        automatic_resume: false,
        new_summary_allowed: false,
      },
      'task-voice-001',
    );
    expect(obs.interaction_state).toBe('WAITING_APPROVAL');
    expect(obs.approvals[0]?.withdrawable).toBe(false);

    const auth = new InMemoryAuthStore();
    auth.setToken('console', 'synthetic-voice-health-token');
    const http = new HttpCoCoClient({
      config: { baseUrl: 'https://coco.example.invalid' },
      auth,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            device_id: 'coco-01',
            online: true,
            device: {
              voice_state: 'SPEAKING',
              duplex_mode: 'HALF_DUPLEX_GATED',
              aec_frontend: {
                freshness: 'UNKNOWN',
                report_age_ms: null,
                max_report_age_ms: null,
                observation: null,
                scope: 'SOFTWARE_SAMPLE',
                transit_age_known: false,
              },
            },
            server: {
              turn_in_flight: true,
              active_turn: {
                trace_id: 'tr-1122334455667788',
                active: true,
                bound_generation: 3,
                stage: 'playback',
                task_id: 'task-voice-001',
                approval_ids: ['ap-voice-01'],
                pending_approval_count: 1,
                sentence_streaming: true,
                first_speakable_segment_ms: 95,
                audio_sent: true,
                tool_calls: 1,
                started_at: 1900000010,
              },
              last_turn: {
                trace_id: 'tr-0000000000000001',
                ok: true,
                stage: 'playback',
                task_id: 'task-voice-000',
                approval_ids: [],
                pending_approval_count: 0,
                audio_sent: true,
                tts_segments_dispatched: 2,
                tts_segments_played: 2,
                tts_stream_complete: true,
                tool_calls: 0,
                started_at: 1900000000,
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });

    const vh = await http.deviceVoiceHealth('coco-01');
    expect(vh.voice.state).toBe('SPEAKING');
    expect(vh.active_turn?.task_id).toBe('task-voice-001');
    expect(vh.active_turn?.pending_approval_count).toBe(1);
    expect(vh.active_turn?.first_speakable_segment_ms).toBe(95);
    expect(vh.last_turn?.task_id).toBe('task-voice-000');
  });
});
