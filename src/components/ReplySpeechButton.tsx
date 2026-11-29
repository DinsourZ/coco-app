import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { replySpeechSegments } from '@coco/protocol';
import { startReplySpeech, type ReplySpeechJob, type ReplySpeechState } from '../audio/replySpeech';
import { useCoCo } from '../context/CoCoContext';
import { colors, MIN_TOUCH_TARGET, spacing } from '../theme/tokens';

export function ReplySpeechButton({ text }: { text: string }) {
  const { client, authRevision, mode } = useCoCo();
  const scope = useRef({ client, authRevision, mode, version: 0 });
  if (scope.current.client !== client || scope.current.authRevision !== authRevision || scope.current.mode !== mode) {
    scope.current = { client, authRevision, mode, version: scope.current.version + 1 };
  }
  const version = scope.current.version;
  return <SpeechForScope key={version} text={text} currentScope={() => scope.current.version === version} />;
}

function SpeechForScope({ text, currentScope }: { text: string; currentScope: () => boolean }) {
  const { client, mode, authStore, isForeground } = useCoCo();
  const [state, setState] = useState<ReplySpeechState | null>(null);
  const owner = useRef<ReplySpeechJob | null>(null), mounted = useRef(true);
  const foreground = useRef(isForeground); foreground.current = isForeground;
  const currentText = useRef(text); currentText.current = text;
  const revision = useRef(authStore.getRevision()).current;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; owner.current?.cancel(); owner.current = null; };
  }, []);
  useEffect(() => () => { owner.current?.cancel(); owner.current = null; }, [text]);
  useEffect(() => {
    if (!isForeground) {
      owner.current?.cancel(); owner.current = null;
      setState(value => value ? { ...value, phase: 'cancelled' } : null);
    }
  }, [isForeground]);
  const ready = Boolean(client && isForeground && (mode === 'mock' || authStore.hasToken('console')));
  const speak = () => {
    if (owner.current) { owner.current.cancel(); return; }
    if (!client || !ready || !currentScope() || authStore.getRevision() !== revision) return;
    const requestedText = text;
    const parts = mode === 'mock' ? ['Synthetic sample tone'] : replySpeechSegments(text);
    if (!parts.length) return;
    setState({ phase: 'preparing', part: 1, total: parts.length });
    let job: ReplySpeechJob;
    job = startReplySpeech({
      parts,
      load: (part, signal) => client.fetchReplySpeechWav(part, undefined, signal),
      current: () => mounted.current && currentScope() && foreground.current
        && authStore.getRevision() === revision && currentText.current === requestedText,
      onState: next => {
        if (!mounted.current || !currentScope() || owner.current !== job || authStore.getRevision() !== revision) return;
        setState(next);
        if (['finished', 'failed', 'cancelled'].includes(next.phase)) owner.current = null;
      },
    });
    owner.current = job;
  };
  const busy = state?.phase === 'preparing' || state?.phase === 'playing';
  const caption = !state ? '' : state.phase === 'preparing' ? `Preparing part ${state.part}/${state.total}…`
    : state.phase === 'playing' ? `Playing part ${state.part}/${state.total}`
    : state.phase === 'finished' ? 'Playback finished.' : state.phase === 'cancelled' ? 'Playback stopped.'
    : `Audio unavailable${state.part ? ` at part ${state.part}/${state.total}` : ''}. Check voice setup and the native app build.`;
  return <View style={styles.root}>
    <Pressable accessibilityRole="button" style={styles.button} disabled={!ready || !text.trim()} onPress={speak}>
      <Text style={styles.label}>{busy ? 'Stop reading' : mode === 'mock' ? 'Play sample audio'
        : Array.from(text).length > 2000 ? 'Read first 2000 characters' : 'Read reply'}</Text>
    </Pressable>
    {caption ? <Text accessibilityLiveRegion="polite" style={styles.caption}>{caption}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  root: { gap: spacing.xs },
  button: { minHeight: MIN_TOUCH_TARGET, alignSelf: 'flex-start', justifyContent: 'center', paddingHorizontal: spacing.xs },
  label: { color: colors.accentDark, fontSize: 12, fontWeight: '700' },
  caption: { color: colors.textMuted, fontSize: 11 },
});
