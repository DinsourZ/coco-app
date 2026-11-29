import { ApiError, operatorErrorMessage, type CoCoClient } from '@coco/api-client';
import {
  generateChatRequestId,
  replySpeechSegments,
  type ChatResponse,
  type VoiceSpeechWavResult,
} from '@coco/protocol';
import type { NativeVoiceCapture } from './nativeVoiceCapture';
import { startReplySpeech, stopReplySpeech, type PrepareReplySpeech } from './replySpeech';

export type VoiceCallSendPolicy = 'review_each' | 'auto_safe_qa';

export type VoiceCallPhase =
  | 'idle'
  | 'checking_readiness'
  | 'preparing_mic'
  | 'listening'
  | 'transcribing'
  | 'awaiting_confirmation'
  | 'thinking'
  | 'speaking'
  | 'paused_tool_review'
  | 'completed'
  | 'ended'
  | 'failed';

export interface VoiceCallSnapshot {
  phase: VoiceCallPhase;
  turn: number;
  maxTurns: number;
  elapsedMs: number;
  pendingTranscript: string;
  pauseReason: string | null;
  error: string | null;
  halfDuplexLeased: true;
  hardwareAudioVerified: false;
}

export interface VoiceCallTurnRecord {
  requestId: string;
  userText: string;
  response: ChatResponse;
}

export type CaptureFactory = (
  signal: AbortSignal,
  callbacks: {
    onProgress(ms: number): void;
    onLimit(): void;
    onInterrupted(): void;
  },
) => Promise<NativeVoiceCapture>;

const ACTUATION_OR_PRIVILEGED_PATTERN =
  /\b(stop|halt|move|forward|backward|left|right|turn|spin|servo|motor|track|beep|face|head|shell|exec|command|delete|remove|ota|flash|revoke|rotate)\b|(停|急停|前进|后退|向前|向后|左转|右转|向左|向右|移动|转动|电机|舵机|履带|抬头|低头|摇头|表情|蜂鸣|执行命令|删除|刷写)/iu;

/**
 * Determines whether a recognized voice transcript must pause for explicit
 * human confirmation even when `auto_safe_qa` hands-free mode is selected.
 */
export function transcriptRequiresVoiceConfirmation(
  transcript: string,
  policy: VoiceCallSendPolicy,
): { required: boolean; reason: string | null } {
  if (policy === 'review_each') {
    return {
      required: true,
      reason: 'Confirm or edit recognized speech before sending this turn.',
    };
  }
  if (ACTUATION_OR_PRIVILEGED_PATTERN.test(transcript)) {
    return {
      required: true,
      reason:
        'Device control, STOP, or privileged action keyword detected — review explicitly before sending (use the red STOP bar for immediate emergency stop).',
    };
  }
  return { required: false, reason: null };
}

export interface VoiceCallSessionHandle {
  finishSpeakingNow(): void;
  confirmPendingTurn(editedText?: string): void;
  skipPendingTurn(): void;
  resumeAfterToolReview(): void;
  end(): void;
  readonly done: Promise<void>;
}

export interface StartVoiceCallOptions {
  client: CoCoClient;
  policy: VoiceCallSendPolicy;
  maxTurns?: number;
  getDeviceId: () => string | undefined;
  getConversationId: () => string | undefined;
  getModelProfileId: () => string | null;
  getMaxModelCalls: () => number;
  current: () => boolean;
  onState: (snapshot: VoiceCallSnapshot) => void;
  onTurnDispatched?: (requestId: string, userText: string) => void;
  onTurnCompleted: (record: VoiceCallTurnRecord) => void;
  captureFactory?: CaptureFactory;
  prepareSpeech?: PrepareReplySpeech;
}

/**
 * Bounded, strictly half-duplex multi-turn voice conversation controller.
 *
 * Safety & audio invariants:
 * - Recording and reply playback never overlap; each acquires `nativeAudioLease`
 *   sequentially (`capture.finish()` + `dispose()` complete before chat/TTS).
 * - Bounded `maxTurns` (1..8, default 4) prevents runaway background loops.
 * - Any actuation/privileged phrase or `review_each` policy pauses in
 *   `awaiting_confirmation`; any tool/approval outcome pauses in `paused_tool_review`.
 */
export function startVoiceCallSession(options: StartVoiceCallOptions): VoiceCallSessionHandle {
  stopReplySpeech();
  const maxTurns = Math.max(1, Math.min(8, Math.trunc(options.maxTurns ?? 4)));
  const sessionController = new AbortController();

  let phase: VoiceCallPhase = 'checking_readiness';
  let turn = 0;
  let elapsedMs = 0;
  let pendingTranscript = '';
  let pauseReason: string | null = null;
  let errorText: string | null = null;
  let ended = false;

  let finishRecordingTrigger: (() => void) | null = null;
  let confirmDecisionResolver:
    | ((decision: { action: 'send'; text: string } | { action: 'skip' } | { action: 'end' }) => void)
    | null = null;
  let resumeReviewResolver: ((resume: boolean) => void) | null = null;
  let activeCapture: NativeVoiceCapture | null = null;
  let activeChatRequestId: string | null = null;

  const isAlive = () => !ended && !sessionController.signal.aborted && options.current();

  const emit = () => {
    options.onState({
      phase,
      turn,
      maxTurns,
      elapsedMs,
      pendingTranscript,
      pauseReason,
      error: errorText,
      halfDuplexLeased: true,
      hardwareAudioVerified: false,
    });
  };

  const shutdown = (terminalPhase: 'ended' | 'completed' | 'failed', err?: string) => {
    if (ended) return;
    ended = true;
    phase = terminalPhase;
    if (err) errorText = err;
    sessionController.abort();
    stopReplySpeech();
    if (activeCapture) {
      const cap = activeCapture;
      activeCapture = null;
      void cap.dispose().catch(() => {});
    }
    if (activeChatRequestId) {
      const reqId = activeChatRequestId;
      activeChatRequestId = null;
      void options.client.cancelChatRequest(reqId).catch(() => {});
    }
    confirmDecisionResolver?.({ action: 'end' });
    confirmDecisionResolver = null;
    resumeReviewResolver?.(false);
    resumeReviewResolver = null;
    finishRecordingTrigger = null;
    emit();
  };

  const loadSpeechWav = (text: string, signal: AbortSignal): Promise<VoiceSpeechWavResult> =>
    options.client.fetchReplySpeechWav(text, undefined, signal);

  const runLoop = async () => {
    try {
      emit();
      if (!isAlive()) {
        shutdown('ended');
        return;
      }
      const readiness = await options.client.mobileVoiceAvailability(sessionController.signal);
      if (!isAlive()) {
        shutdown('ended');
        return;
      }
      if (readiness.state !== 'CONFIGURED') {
        throw new ApiError(503, 'Voice unavailable', readiness.reason ?? 'ASR_UNAVAILABLE');
      }

      const createCapture: CaptureFactory =
        options.captureFactory ??
        (await import('./nativeVoiceCapture')).prepareNativeVoiceCapture;

      while (turn < maxTurns && isAlive()) {
        turn += 1;
        elapsedMs = 0;
        pendingTranscript = '';
        pauseReason = null;
        errorText = null;
        phase = 'preparing_mic';
        emit();

        // 1. Half-duplex Capture Phase
        let hitLimit = false;
        let wasInterrupted = false;
        let stopRequested!: () => void;
        const waitForStop = new Promise<void>((resolve) => {
          stopRequested = resolve;
          finishRecordingTrigger = resolve;
        });

        const capture = await createCapture(sessionController.signal, {
          onProgress: (ms) => {
            if (!isAlive()) return;
            elapsedMs = ms;
            if (phase === 'listening') emit();
          },
          onLimit: () => {
            hitLimit = true;
            stopRequested();
          },
          onInterrupted: () => {
            wasInterrupted = true;
            stopRequested();
          },
        });

        if (!isAlive()) {
          await capture.dispose().catch(() => {});
          shutdown('ended');
          return;
        }

        activeCapture = capture;
        phase = 'listening';
        emit();

        if (!hitLimit && !wasInterrupted) {
          await waitForStop;
        }
        finishRecordingTrigger = null;

        if (!isAlive()) {
          activeCapture = null;
          await capture.dispose().catch(() => {});
          shutdown('ended');
          return;
        }
        if (wasInterrupted) {
          activeCapture = null;
          await capture.dispose().catch(() => {});
          shutdown('failed', 'Microphone recording was interrupted; continuous session stopped.');
          return;
        }

        phase = 'transcribing';
        emit();
        let encodedBytes: Uint8Array;
        try {
          encodedBytes = await capture.finish();
        } finally {
          activeCapture = null;
          await capture.dispose().catch(() => {});
        }

        if (!isAlive()) {
          shutdown('ended');
          return;
        }

        const draft = await options.client.transcribeMobileDraft(
          encodedBytes,
          sessionController.signal,
        );
        if (!isAlive()) {
          shutdown('ended');
          return;
        }

        let userText = draft.text.trim();
        if (!userText) {
          shutdown('failed', 'No speech recognized in turn; continuous session stopped.');
          return;
        }

        // 2. Safety Confirmation Gate
        const gate = transcriptRequiresVoiceConfirmation(userText, options.policy);
        if (gate.required) {
          pendingTranscript = userText;
          pauseReason = gate.reason;
          phase = 'awaiting_confirmation';
          emit();

          const decision = await new Promise<
            { action: 'send'; text: string } | { action: 'skip' } | { action: 'end' }
          >((resolve) => {
            confirmDecisionResolver = resolve;
          });
          confirmDecisionResolver = null;

          if (!isAlive() || decision.action === 'end') {
            shutdown('ended');
            return;
          }
          if (decision.action === 'skip') {
            pendingTranscript = '';
            pauseReason = null;
            continue;
          }
          userText = decision.text.trim();
          pendingTranscript = '';
          pauseReason = null;
          if (!userText) continue;
        }

        // 3. Chat Turn Execution
        phase = 'thinking';
        emit();
        const reqId = generateChatRequestId();
        activeChatRequestId = reqId;
        options.onTurnDispatched?.(reqId, userText);

        let chatResp: ChatResponse;
        try {
          chatResp = await options.client.chat(
            userText,
            options.getDeviceId(),
            options.getConversationId(),
            {
              requestId: reqId,
              modelProfileId: options.getModelProfileId(),
              maxModelCalls: options.getMaxModelCalls(),
              signal: sessionController.signal,
            },
          );
        } finally {
          activeChatRequestId = null;
        }

        if (!isAlive()) {
          shutdown('ended');
          return;
        }

        options.onTurnCompleted({
          requestId: reqId,
          userText,
          response: chatResp,
        });

        // 4. Half-duplex Reply Speech Playback Phase
        const parts = replySpeechSegments(chatResp.text);
        if (parts.length > 0 && isAlive()) {
          phase = 'speaking';
          emit();
          const speechJob = startReplySpeech({
            parts,
            load: loadSpeechWav,
            current: isAlive,
            onState: () => {},
            prepare: options.prepareSpeech,
          });
          await speechJob.done;
        }

        if (!isAlive()) {
          shutdown('ended');
          return;
        }

        // 5. Post-Turn Tool / Pending Approval Safety Gate
        const hasSensitiveToolOrApproval = chatResp.tool_calls.some(
          (tc) => tc.status === 'pending_approval' || tc.category !== 'safe' || tc.status === 'failed',
        );
        if (hasSensitiveToolOrApproval && turn < maxTurns) {
          pauseReason =
            'Tool call or pending approval occurred in this turn. Review device/approval state before resuming next voice turn.';
          phase = 'paused_tool_review';
          emit();

          const shouldResume = await new Promise<boolean>((resolve) => {
            resumeReviewResolver = resolve;
          });
          resumeReviewResolver = null;
          pauseReason = null;
          if (!isAlive() || !shouldResume) {
            shutdown('ended');
            return;
          }
        }
      }

      if (isAlive()) {
        shutdown('completed');
      } else {
        shutdown('ended');
      }
    } catch (err) {
      if (!isAlive()) {
        shutdown('ended');
        return;
      }
      const msg =
        err instanceof ApiError
          ? operatorErrorMessage(err, 'Continuous voice session stopped due to server error.')
          : err instanceof Error && err.message === 'Microphone permission required'
            ? 'Microphone permission required in phone settings.'
            : err instanceof Error
              ? err.message
              : 'Continuous voice session failed.';
      shutdown('failed', msg);
    }
  };

  const done = runLoop();

  return {
    finishSpeakingNow: () => {
      finishRecordingTrigger?.();
    },
    confirmPendingTurn: (editedText?: string) => {
      const textToSend = (editedText ?? pendingTranscript).trim();
      confirmDecisionResolver?.({ action: 'send', text: textToSend });
    },
    skipPendingTurn: () => {
      confirmDecisionResolver?.({ action: 'skip' });
    },
    resumeAfterToolReview: () => {
      resumeReviewResolver?.(true);
    },
    end: () => {
      shutdown('ended');
    },
    done,
  };
}
