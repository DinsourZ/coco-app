import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ApiError, operatorErrorMessage } from '@coco/api-client';
import { MOBILE_RECORDING_MS } from '@coco/protocol';
import { useCoCo } from '../context/CoCoContext';
import type { NativeVoiceCapture } from '../audio/nativeVoiceCapture';
import { stopReplySpeech } from '../audio/replySpeech';
import { colors, MIN_TOUCH_TARGET, radii, spacing } from '../theme/tokens';

interface CaptureJob {
  controller: AbortController; capture: NativeVoiceCapture | null; finishing: boolean;
  deadline?: ReturnType<typeof setTimeout>;
}

export function NativeVoiceInput({ onUseDraft, disabled }: { onUseDraft(text: string): void; disabled: boolean }) {
  const { client, authRevision, mode } = useCoCo();
  const scope = useRef({ client, authRevision, mode, version: 0 });
  if (scope.current.client !== client || scope.current.authRevision !== authRevision || scope.current.mode !== mode) {
    scope.current = { client, authRevision, mode, version: scope.current.version + 1 };
  }
  const version = scope.current.version;
  return <ScopedVoiceInput key={version} disabled={disabled} onUseDraft={onUseDraft}
    scopeCurrent={() => scope.current.version === version} />;
}

function ScopedVoiceInput({ onUseDraft, disabled, scopeCurrent }: {
  onUseDraft(text: string): void; disabled: boolean; scopeCurrent(): boolean;
}) {
  const { client, authStore, mode, isForeground } = useCoCo();
  const [phase, setPhase] = useState<'idle' | 'preparing' | 'recording' | 'transcribing'>('idle');
  const [elapsed, setElapsed] = useState(0), [draft, setDraft] = useState(''), [error, setError] = useState<string | null>(null);
  const mounted = useRef(true), foreground = useRef(isForeground); foreground.current = isForeground;
  const revision = useRef(authStore.getRevision()).current;
  const owner = useRef<CaptureJob | null>(null);
  const current = () => mounted.current && foreground.current && scopeCurrent() && authStore.getRevision() === revision;
  const cancel = () => {
    const job = owner.current; owner.current = null;
    if (job) { clearTimeout(job.deadline); job.controller.abort(); void job.capture?.dispose().catch(() => {}); }
  };
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; cancel(); };
  }, []);
  useEffect(() => {
    if (!isForeground || disabled) { cancel(); setPhase('idle'); setDraft(''); }
  }, [isForeground, disabled]);

  const finish = async () => {
    const job = owner.current;
    if (!job?.capture || job.finishing || !current()) return;
    job.finishing = true; setPhase('transcribing');
    clearTimeout(job.deadline);
    job.deadline = setTimeout(() => {
      if (owner.current !== job) return;
      cancel();
      if (current()) { setPhase('idle'); setError('Voice draft timed out. Record again when ready.'); }
    }, 60000);
    try {
      let bytes: Uint8Array | null = await job.capture.finish();
      if (!current() || owner.current !== job || job.controller.signal.aborted) return;
      const result = await client!.transcribeMobileDraft(bytes, job.controller.signal); bytes = null;
      if (current() && owner.current === job && !job.controller.signal.aborted) setDraft(result.text);
    } catch (err) {
      if (current() && owner.current === job && !job.controller.signal.aborted) {
        setError(operatorErrorMessage(err, 'Recording unavailable. Check microphone access and the native app build.'));
      }
    } finally {
      clearTimeout(job.deadline); await job.capture.dispose().catch(() => {});
      if (owner.current === job) { owner.current = null; if (current()) setPhase('idle'); }
    }
  };
  const start = async () => {
    if (!client || mode !== 'live' || !current() || !authStore.hasToken('console') || disabled || owner.current) return;
    stopReplySpeech(); setDraft(''); setError(null); setElapsed(0); setPhase('preparing');
    const job: CaptureJob = { controller: new AbortController(), capture: null, finishing: false };
    owner.current = job;
    job.deadline = setTimeout(() => {
      if (owner.current !== job) return;
      cancel(); if (current()) { setPhase('idle'); setError('Microphone setup timed out. Tap Record again when ready.'); }
    }, 20000);
    try {
      const availability = await client.mobileVoiceAvailability(job.controller.signal);
      if (!current() || owner.current !== job || job.controller.signal.aborted) return;
      if (availability.state !== 'CONFIGURED') throw new ApiError(503, 'Voice unavailable', availability.reason ?? 'ASR_UNAVAILABLE');
      const { prepareNativeVoiceCapture } = await import('../audio/nativeVoiceCapture');
      if (!current() || owner.current !== job) return;
      const capture = await prepareNativeVoiceCapture(job.controller.signal, {
        onProgress: ms => { if (current() && owner.current === job) setElapsed(ms); },
        onLimit: () => { if (current() && owner.current === job) void finish(); },
        onInterrupted: () => {
          if (owner.current !== job || job.controller.signal.aborted) return;
          cancel(); if (current()) { setPhase('idle'); setError('Recording interrupted. Tap Record again when ready.'); }
        },
      });
      if (!current() || owner.current !== job || job.controller.signal.aborted) { await capture.dispose(); return; }
      job.capture = capture; clearTimeout(job.deadline); setPhase('recording');
    } catch (err) {
      if (current() && owner.current === job) {
        cancel(); setPhase('idle');
        setError(err instanceof ApiError ? operatorErrorMessage(err, 'Phone voice transcription is unavailable on this server.')
          : err instanceof Error && err.message === 'Microphone permission required'
          ? 'Allow microphone access in phone settings to record a voice draft.'
          : 'Microphone unavailable. Check permission and install a native build with recording support.');
      }
    }
  };
  if (mode === 'mock') return <Text style={styles.caption}>Microphone transcription requires Live Mode. Synthetic session controls below do not capture audio.</Text>;
  return <View style={styles.root}>
    <Text style={styles.caption}>Record up to 7 seconds. Speech becomes an editable draft; use it in the composer, then press Send.</Text>
    <View style={styles.row}>
      <Pressable accessibilityRole="button" style={styles.button} disabled={disabled || phase === 'preparing' || phase === 'transcribing' || !isForeground || !authStore.hasToken('console')}
        onPress={() => { if (phase === 'recording') void finish(); else void start(); }}>
        <Text style={styles.label}>{phase === 'recording' ? 'Stop & transcribe' : phase === 'preparing' ? 'Opening microphone…' : phase === 'transcribing' ? 'Transcribing…' : 'Record voice'}</Text>
      </Pressable>
      {phase !== 'idle' ? <Pressable accessibilityRole="button" style={styles.button} onPress={() => { cancel(); setPhase('idle'); }}><Text style={styles.label}>Cancel recording</Text></Pressable> : null}
    </View>
    {phase === 'recording' ? <Text accessibilityLiveRegion="polite" style={styles.caption}>Recording {(elapsed / 1000).toFixed(1)} / {MOBILE_RECORDING_MS / 1000} s</Text> : null}
    {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
    {draft ? <View style={styles.root}>
      <TextInput accessibilityLabel="Recognized voice draft" multiline style={styles.input} value={draft} onChangeText={setDraft} maxLength={2000} />
      <View style={styles.row}>
        <Pressable style={styles.button} disabled={!draft.trim() || disabled} onPress={() => { if (current()) { onUseDraft(draft.trim()); setDraft(''); } }}><Text style={styles.label}>Use draft</Text></Pressable>
        <Pressable style={styles.button} onPress={() => setDraft('')}><Text style={styles.label}>Discard draft</Text></Pressable>
      </View>
    </View> : null}
  </View>;
}
const styles = StyleSheet.create({
  root: { gap: spacing.xs }, row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  button: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center', paddingHorizontal: spacing.sm },
  label: { color: colors.accentDark, fontSize: 13, fontWeight: '600' }, caption: { color: colors.textSecondary, fontSize: 12 },
  error: { color: colors.danger, fontSize: 12 },
  input: { minHeight: 60, padding: spacing.sm, backgroundColor: colors.surfaceAlt, color: colors.textPrimary, borderRadius: radii.sm },
});
