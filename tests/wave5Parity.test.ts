import { describe, expect, it, vi } from 'vitest';
import {
  HttpCoCoClient,
  InMemoryAuthStore,
  MockCoCoClient,
  openAppSocket,
  operatorErrorMessage,
  ApiError,
  type WebSocketLike,
} from '@coco/api-client';
import {
  advanceAecFrontendReport,
  classifySpeechDelivery,
  readAecFrontendReport,
  readWorkflowFinalResult,
  receiveAecFrontendReport,
  type AppSocketStatus,
} from '@coco/protocol';
import { SYNTHETIC_CONSOLE_TOKEN, SYNTHETIC_HTTPS_URL } from './fixtures/synthetic';

class FakeSocket implements WebSocketLike {
  readyState = 0;
  sent: string[] = [];
  closed = false;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private listeners = new Map<string, Array<(ev: any) => void>>();

  constructor(public readonly url: string) {}

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  addEventListener(type: string, listener: (ev: any) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
    this.readyState = 3;
    this.emit('close', { code: 1000 });
  }

  emit(type: string, ev?: unknown): void {
    if (type === 'open') this.readyState = 1;
    if (type === 'close') this.readyState = 3;
    (this.listeners.get(type) ?? []).forEach((fn) => fn(ev));
  }
}

describe('Wave-5 CoCo OS parity contracts in coco-app', () => {
  it('retires /ws/app immediately when console credentials rotate or clear (including A->B->A)', () => {
    vi.useFakeTimers();
    try {
      const auth = new InMemoryAuthStore();
      auth.setToken('console', SYNTHETIC_CONSOLE_TOKEN);
      const sockets: FakeSocket[] = [];
      const messages: Array<{ type: string }> = [];
      const statuses: AppSocketStatus[] = [];

      const handle = openAppSocket({
        config: { baseUrl: SYNTHETIC_HTTPS_URL },
        auth,
        keepaliveMs: 1_000,
        onMessage: (m) => messages.push(m),
        onStatus: (s) => statuses.push(s),
        webSocketFactory: (url) => {
          const s = new FakeSocket(url);
          sockets.push(s);
          return s;
        },
      });

      expect(handle).not.toBeNull();
      expect(sockets).toHaveLength(1);
      sockets[0].emit('open');
      expect(statuses).toContain('connected');

      // Rotate console token A -> B -> A; original handle must stay permanently retired.
      auth.setToken('console', 'replacement-console-token-b');
      auth.setToken('console', SYNTHETIC_CONSOLE_TOKEN);

      expect(sockets[0].closed).toBe(true);
      expect(handle!.sendJson({ type: 'ping' })).toBe(false);

      // Late server message or timer advance must never invoke stale callbacks or reconnect.
      sockets[0].emit('message', { data: JSON.stringify({ type: 'app.device_update' }) });
      vi.advanceTimersByTime(20_000);
      expect(messages).toHaveLength(0);
      expect(sockets).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('validates complete workflow final replies and rejects mismatched char/byte counts', () => {
    const text = '设备就绪摘要：0 HIGH/CRIT，STOP 独立通道正常。';
    const chars = Array.from(text).length;
    const bytes = new TextEncoder().encode(text).byteLength;

    const valid = readWorkflowFinalResult(
      {
        schema_version: 1,
        task_id: 'wf-01',
        storage: 'PERSISTED',
        state: 'AVAILABLE',
        status: 'succeeded',
        text,
        text_chars: chars,
        text_bytes: bytes,
      },
      'wf-01',
    );
    expect(valid.state).toBe('AVAILABLE');
    if (valid.state === 'AVAILABLE') {
      expect(valid.text).toBe(text);
      expect(valid.text_bytes).toBe(bytes);
    }

    expect(() =>
      readWorkflowFinalResult(
        {
          schema_version: 1,
          task_id: 'wf-01',
          storage: 'PERSISTED',
          state: 'AVAILABLE',
          status: 'succeeded',
          text,
          text_chars: chars + 1,
          text_bytes: bytes,
        },
        'wf-01',
      ),
    ).toThrow(/Invalid complete workflow result/);
  });

  it('dates AEC software samples conservatively and distinguishes partial vs completed speech', () => {
    const wire = {
      freshness: 'REPORTED',
      report_age_ms: 200,
      max_report_age_ms: 1_000,
      scope: 'SOFTWARE_SAMPLE',
      transit_age_known: false,
      observation: {
        mode: 'FILTERED_SOFTWARE',
        domain_revision: 2,
        filtered_blocks: 64,
        bypassed_blocks: 0,
        rejected_calls: 0,
        invalidations: 0,
        aligned_samples: 640,
        max_span_samples: 1_600,
        counters_saturated: false,
        source_age_ms: 12,
        hardware_acoustic_verified: false,
        full_duplex_enabled: false,
      },
    };
    expect(readAecFrontendReport(wire)?.freshness).toBe('REPORTED');

    // Reject if hardware_acoustic_verified is forged as true
    expect(
      readAecFrontendReport({
        ...wire,
        observation: { ...wire.observation, hardware_acoustic_verified: true },
      }),
    ).toBeNull();

    const received = receiveAecFrontendReport(
      wire,
      { wallMs: 10_000, monotonicMs: 1_000 },
      { wallMs: 10_100, monotonicMs: 1_100 },
    );
    expect(received?.current.freshness).toBe('REPORTED');
    expect(received?.current.report_age_ms).toBe(300);

    // Advance past max_report_age_ms -> automatically transitions to STALE & clears observation
    const expired = advanceAecFrontendReport(received!, {
      wallMs: 10_900,
      monotonicMs: 1_900,
    });
    expect(expired?.current.freshness).toBe('STALE');
    expect(expired?.current.observation).toBeNull();

    expect(
      classifySpeechDelivery({
        audio_sent: true,
        status: 'completed',
        tts_segments_dispatched: 3,
        tts_segments_played: 3,
        tts_stream_complete: true,
      }),
    ).toBe('COMPLETED_PLAYBACK');
    expect(
      classifySpeechDelivery({
        audio_sent: true,
        status: 'interrupted',
        tts_segments_dispatched: 3,
        tts_segments_played: 1,
        tts_stream_complete: false,
      }),
    ).toBe('PARTIAL_DELIVERY');
  });

  it('supports v2 chat transcripts (UNRESOLVED_TURN + long replies) and Mock parity methods', async () => {
    const auth = new InMemoryAuthStore();
    auth.setToken('console', SYNTHETIC_CONSOLE_TOKEN);
    const longReply = 'A'.repeat(4_500);

    const fetchFn: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          conversation_id: 'conv-v2-01',
          history_format: 2,
          context_status: 'UNRESOLVED_TURN',
          messages: [
            { role: 'user', content: 'Check status' },
            { role: 'assistant', content: longReply },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const live = new HttpCoCoClient({
      config: { baseUrl: SYNTHETIC_HTTPS_URL },
      auth,
      fetchImpl: fetchFn,
    });
    const transcript = await live.chatConversation('conv-v2-01');
    expect(transcript.history_format).toBe(2);
    expect(transcript.context_status).toBe('UNRESOLVED_TURN');
    expect(transcript.messages[1].content.length).toBe(4_500);

    expect(operatorErrorMessage(new ApiError(409, 'gap', 'CHAT_HISTORY_GAP'))).toContain(
      'Previous turn may still be running',
    );

    const mock = new MockCoCoClient();
    const wfRes = await mock.workflowResult('wf-mock-002');
    expect(wfRes.state).toBe('AVAILABLE');
    const vh = await mock.deviceVoiceHealth('mock-coco-01');
    expect(vh.voice.aec_frontend.freshness).toBe('REPORTED');
    const ready = await mock.operationsReadinessReport();
    expect(ready.boundaries.secrets_included).toBe(false);
    expect(ready.boundaries.acoustic_full_duplex_verified).toBe(false);
  });
});
