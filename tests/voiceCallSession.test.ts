import { describe, expect, it } from 'vitest';
import type { CoCoClient } from '@coco/api-client';
import type {
  ChatResponse,
  MobileVoiceAvailability,
  VoiceDraftTranscription,
} from '@coco/protocol';
import {
  startVoiceCallSession,
  transcriptRequiresVoiceConfirmation,
  type VoiceCallPhase,
  type VoiceCallSnapshot,
} from '../src/audio/voiceCallSession';
import { fixtureReplyAudio } from './fixtures/audio';

describe('Bounded half-duplex continuous voice session', () => {
  it('gates actuation, STOP, and review_each transcripts before dispatching chat', () => {
    expect(transcriptRequiresVoiceConfirmation('今天天气怎么样', 'auto_safe_qa').required).toBe(
      false,
    );
    expect(transcriptRequiresVoiceConfirmation('向前移动两步', 'auto_safe_qa').required).toBe(true);
    expect(transcriptRequiresVoiceConfirmation('please move forward', 'auto_safe_qa').required).toBe(
      true,
    );
    expect(transcriptRequiresVoiceConfirmation('普通问答', 'review_each').required).toBe(true);
  });

  it('enforces strict half-duplex turn ordering and pauses on actuation or pending approvals', async () => {
    const timeline: string[] = [];
    const phases: VoiceCallPhase[] = [];
    let latestSnap: VoiceCallSnapshot | null = null;
    let turnIndex = 0;

    const fakeClient = {
      mobileVoiceAvailability: async (): Promise<MobileVoiceAvailability> => ({
        schema_version: 1,
        state: 'CONFIGURED',
        reason: null,
        basis: 'CONFIGURATION',
        microphone_verified: false,
        language: 'zh-CN',
        generation: 1,
        content_type: 'audio/mp4',
        codec: 'aac',
        max_encoded_bytes: 131072,
        max_decoded_bytes: 262144,
        max_recording_ms: 7000,
      }),
      transcribeMobileDraft: async (): Promise<VoiceDraftTranscription> => {
        turnIndex += 1;
        timeline.push(`transcribe:${turnIndex}`);
        return {
          schema_version: 1,
          mode: 'utterance',
          text: turnIndex === 1 ? 'Check battery status' : 'Move forward slightly',
          language: 'en-US',
          generation: 1,
          received_bytes: 3200,
          duration_ms: 100,
        };
      },
      chat: async (text: string): Promise<ChatResponse> => {
        timeline.push(`chat:${text}`);
        const isMove = text.toLowerCase().includes('move');
        return {
          conversation_id: 'conv-voice-01',
          text: isMove ? 'Motion queued for approval.' : 'Battery nominal.',
          tool_calls: isMove
            ? [
                {
                  tool: 'device.motion.forward',
                  args_redacted: { device_id: 'coco-01' },
                  category: 'approval',
                  status: 'pending_approval',
                  approval_id: 'appr-01',
                },
              ]
            : [],
          ai_backend: 'openai_compatible',
        };
      },
      fetchReplySpeechWav: async () => {
        timeline.push('fetchWav');
        return fixtureReplyAudio();
      },
      cancelChatRequest: async () => ({
        schema_version: 1 as const,
        scope: 'process' as const,
        request_id: 'req',
        task_id: null,
        state: 'ALREADY_FINISHED' as const,
      }),
    } as unknown as CoCoClient;

    let sessionHandle!: ReturnType<typeof startVoiceCallSession>;
    sessionHandle = startVoiceCallSession({
      client: fakeClient,
      policy: 'auto_safe_qa',
      maxTurns: 3,
      getDeviceId: () => 'coco-01',
      getConversationId: () => 'conv-voice-01',
      getModelProfileId: () => null,
      getMaxModelCalls: () => 5,
      current: () => true,
      onState: (snap) => {
        latestSnap = snap;
        phases.push(snap.phase);
        if (snap.phase === 'listening') {
          queueMicrotask(() => sessionHandle.finishSpeakingNow());
        } else if (snap.phase === 'awaiting_confirmation') {
          timeline.push('gate:awaiting_confirmation');
          queueMicrotask(() => sessionHandle.confirmPendingTurn('Move forward slightly (confirmed)'));
        } else if (snap.phase === 'paused_tool_review') {
          timeline.push('gate:paused_tool_review');
          queueMicrotask(() => sessionHandle.end());
        }
      },
      onTurnCompleted: () => {},
      captureFactory: async (_signal, _cb) => {
        timeline.push('mic:open');
        return {
          finish: async () => {
            timeline.push('mic:finish');
            return new Uint8Array(64);
          },
          dispose: async () => {
            timeline.push('mic:dispose');
          },
        };
      },
      prepareSpeech: async () => ({
        play: async (_sig, onPlaying) => {
          onPlaying();
          timeline.push('speaker:play');
        },
        dispose: async () => {
          timeline.push('speaker:dispose');
        },
      }),
    });

    await sessionHandle.done;

    // Verify strict half-duplex ordering: mic:dispose ALWAYS precedes chat & speaker:play,
    // and speaker:dispose ALWAYS precedes Turn 2's mic:open!
    expect(timeline).toEqual([
      'mic:open',
      'mic:finish',
      'mic:dispose',
      'transcribe:1',
      'chat:Check battery status',
      'fetchWav',
      'speaker:play',
      'speaker:dispose',
      'mic:open',
      'mic:finish',
      'mic:dispose',
      'transcribe:2',
      'gate:awaiting_confirmation',
      'chat:Move forward slightly (confirmed)',
      'fetchWav',
      'speaker:play',
      'speaker:dispose',
      'gate:paused_tool_review',
    ]);
    expect(latestSnap!.phase).toBe('ended');
    expect(latestSnap!.halfDuplexLeased).toBe(true);
    expect(latestSnap!.hardwareAudioVerified).toBe(false);
    expect(phases).toContain('awaiting_confirmation');
    expect(phases).toContain('paused_tool_review');
  });
});
