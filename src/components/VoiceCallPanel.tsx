import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { MOBILE_RECORDING_MS } from '@coco/protocol';
import {
  startVoiceCallSession,
  type VoiceCallSendPolicy,
  type VoiceCallSessionHandle,
  type VoiceCallSnapshot,
  type VoiceCallTurnRecord,
} from '../audio/voiceCallSession';
import { useCoCo } from '../context/CoCoContext';
import { colors, MIN_TOUCH_TARGET, radii, spacing } from '../theme/tokens';
import { StatusBadge } from './StatusBadge';

export interface VoiceCallPanelProps {
  disabled?: boolean;
  conversationId: string | undefined;
  selectedProfileId: string | null;
  maxModelCalls: number;
  onActiveChange?: (active: boolean) => void;
  onTurnDispatched: (requestId: string, userText: string) => void;
  onTurnCompleted: (record: VoiceCallTurnRecord) => void;
}

const ACTIVE_PHASES = new Set([
  'checking_readiness',
  'preparing_mic',
  'listening',
  'transcribing',
  'awaiting_confirmation',
  'thinking',
  'speaking',
  'paused_tool_review',
]);

export function VoiceCallPanel({
  disabled,
  conversationId,
  selectedProfileId,
  maxModelCalls,
  onActiveChange,
  onTurnDispatched,
  onTurnCompleted,
}: VoiceCallPanelProps) {
  const { client, mode, authStore, authRevision, isForeground, selectedDeviceId } = useCoCo();

  const [policy, setPolicy] = useState<VoiceCallSendPolicy>('review_each');
  const [snap, setSnap] = useState<VoiceCallSnapshot | null>(null);
  const [editableDraft, setEditableDraft] = useState('');

  const handleRef = useRef<VoiceCallSessionHandle | null>(null);
  const mountedRef = useRef(true);
  const convRef = useRef(conversationId);
  convRef.current = conversationId;
  const deviceRef = useRef(selectedDeviceId);
  deviceRef.current = selectedDeviceId;
  const profileRef = useRef(selectedProfileId);
  profileRef.current = selectedProfileId;
  const callsRef = useRef(maxModelCalls);
  callsRef.current = maxModelCalls;

  const isRunning = Boolean(snap && ACTIVE_PHASES.has(snap.phase));

  useEffect(() => {
    onActiveChange?.(isRunning);
  }, [isRunning, onActiveChange]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      handleRef.current?.end();
      handleRef.current = null;
      onActiveChange?.(false);
    };
  }, [onActiveChange]);

  useEffect(() => {
    if (!isForeground || mode !== 'live' || !authStore.hasToken('console')) {
      handleRef.current?.end();
      handleRef.current = null;
    }
  }, [isForeground, mode, authRevision, authStore]);

  const startCall = () => {
    if (
      !client ||
      mode !== 'live' ||
      !isForeground ||
      !authStore.hasToken('console') ||
      disabled ||
      isRunning
    ) {
      return;
    }
    const boundRevision = authStore.getRevision();
    const boundClient = client;

    const session = startVoiceCallSession({
      client,
      policy,
      maxTurns: 4,
      getDeviceId: () => deviceRef.current ?? undefined,
      getConversationId: () => convRef.current,
      getModelProfileId: () => profileRef.current,
      getMaxModelCalls: () => callsRef.current,
      current: () =>
        mountedRef.current &&
        isForeground &&
        authStore.getRevision() === boundRevision &&
        authStore.hasToken('console') &&
        client === boundClient,
      onState: (next) => {
        if (!mountedRef.current) return;
        setSnap(next);
        if (next.phase === 'awaiting_confirmation') {
          setEditableDraft(next.pendingTranscript);
        }
      },
      onTurnDispatched: (reqId, text) => {
        if (mountedRef.current) onTurnDispatched(reqId, text);
      },
      onTurnCompleted: (rec) => {
        if (mountedRef.current) {
          convRef.current = rec.response.conversation_id;
          onTurnCompleted(rec);
        }
      },
    });
    handleRef.current = session;
  };

  if (mode === 'mock') {
    return (
      <View style={styles.box}>
        <Text style={styles.title}>Continuous Half-Duplex Voice Session</Text>
        <Text style={styles.caption}>
          Multi-turn phone voice sessions require Live Mode with a configured CoCo OS backend and
          native microphone build.
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.box}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Continuous Voice Session (Half-Duplex)</Text>
        {snap ? (
          <StatusBadge
            label={`${snap.phase.toUpperCase()} · T${snap.turn}/${snap.maxTurns}`}
            tone={
              snap.phase === 'listening' || snap.phase === 'speaking'
                ? 'accent'
                : snap.phase === 'awaiting_confirmation' || snap.phase === 'paused_tool_review'
                  ? 'warning'
                  : snap.phase === 'failed'
                    ? 'danger'
                    : 'neutral'
            }
          />
        ) : null}
      </View>

      <Text style={styles.caption}>
        Sequential mic → ASR → chat → WAV playback over shared audio lease (max 4 turns). Device
        commands &amp; approvals always pause for explicit review; real-device acoustic
        verification remains separate.
      </Text>

      {!isRunning ? (
        <View style={styles.row}>
          <Pressable
            style={[styles.chip, policy === 'review_each' && styles.chipActive]}
            onPress={() => setPolicy('review_each')}
          >
            <Text style={styles.chipText}>Confirm Each Turn (Safe)</Text>
          </Pressable>
          <Pressable
            style={[styles.chip, policy === 'auto_safe_qa' && styles.chipActive]}
            onPress={() => setPolicy('auto_safe_qa')}
          >
            <Text style={styles.chipText}>Hands-Free Q&amp;A (Gate Commands)</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.row}>
        {!isRunning ? (
          <Pressable
            accessibilityRole="button"
            style={[
              styles.primaryBtn,
              (disabled || !isForeground || !authStore.hasToken('console')) && styles.btnDisabled,
            ]}
            disabled={disabled || !isForeground || !authStore.hasToken('console')}
            onPress={startCall}
          >
            <Text style={styles.primaryBtnText}>Start 4-Turn Voice Session</Text>
          </Pressable>
        ) : (
          <>
            {snap?.phase === 'listening' ? (
              <Pressable
                accessibilityRole="button"
                style={styles.primaryBtn}
                onPress={() => handleRef.current?.finishSpeakingNow()}
              >
                <Text style={styles.primaryBtnText}>
                  Done Speaking ({(snap.elapsedMs / 1000).toFixed(1)}/{MOBILE_RECORDING_MS / 1000}s)
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              style={styles.dangerBtn}
              onPress={() => handleRef.current?.end()}
            >
              <Text style={styles.dangerBtnText}>End Voice Session</Text>
            </Pressable>
          </>
        )}
      </View>

      {snap?.phase === 'awaiting_confirmation' ? (
        <View style={styles.gateBox}>
          {snap.pauseReason ? <Text style={styles.warnText}>{snap.pauseReason}</Text> : null}
          <TextInput
            accessibilityLabel="Confirm continuous voice turn transcript"
            multiline
            style={styles.input}
            value={editableDraft}
            onChangeText={setEditableDraft}
            maxLength={2000}
          />
          <View style={styles.row}>
            <Pressable
              style={[styles.primaryBtn, !editableDraft.trim() && styles.btnDisabled]}
              disabled={!editableDraft.trim()}
              onPress={() => handleRef.current?.confirmPendingTurn(editableDraft)}
            >
              <Text style={styles.primaryBtnText}>Confirm &amp; Send Turn</Text>
            </Pressable>
            <Pressable
              style={styles.chip}
              onPress={() => handleRef.current?.skipPendingTurn()}
            >
              <Text style={styles.chipText}>Skip Turn</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {snap?.phase === 'paused_tool_review' ? (
        <View style={styles.gateBox}>
          <Text style={styles.warnText}>{snap.pauseReason}</Text>
          <Pressable
            style={styles.primaryBtn}
            onPress={() => handleRef.current?.resumeAfterToolReview()}
          >
            <Text style={styles.primaryBtnText}>Reviewed Outcomes · Next Turn</Text>
          </Pressable>
        </View>
      ) : null}

      {snap?.error ? <Text style={styles.errorText}>{snap.error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    marginTop: spacing.xs,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
    gap: spacing.xs,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  title: { fontSize: 13, fontWeight: '800', color: colors.textPrimary },
  caption: { fontSize: 11, color: colors.textSecondary, lineHeight: 16 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center' },
  chip: {
    minHeight: 36,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceAlt,
    justifyContent: 'center',
  },
  chipActive: { backgroundColor: colors.accentSoft },
  chipText: { fontSize: 12, fontWeight: '700', color: colors.textPrimary },
  primaryBtn: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    backgroundColor: colors.accent,
    justifyContent: 'center',
    alignItems: 'center',
  },
  primaryBtnText: { fontSize: 12, fontWeight: '800', color: '#ffffff' },
  dangerBtn: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    backgroundColor: colors.danger,
    justifyContent: 'center',
    alignItems: 'center',
  },
  dangerBtnText: { fontSize: 12, fontWeight: '800', color: '#ffffff' },
  btnDisabled: { opacity: 0.45 },
  gateBox: {
    backgroundColor: colors.surfaceAlt,
    padding: spacing.sm,
    borderRadius: radii.sm,
    gap: spacing.xs,
  },
  input: {
    minHeight: 54,
    backgroundColor: colors.surface,
    borderRadius: radii.sm,
    padding: spacing.sm,
    fontSize: 13,
    color: colors.textPrimary,
  },
  warnText: { fontSize: 12, fontWeight: '700', color: colors.warning },
  errorText: { fontSize: 12, fontWeight: '600', color: colors.danger },
});
