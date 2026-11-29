import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { WorkflowSnapshot } from '@coco/protocol';
import { useCoCo } from '../context/CoCoContext';
import { followWorkflow } from '../workflows/followWorkflow';
import { colors, MIN_TOUCH_TARGET, spacing } from '../theme/tokens';

export function WorkflowActivityStrip({ snapshot, suspended, onObservation, onOpen, onDismiss }: {
  snapshot: WorkflowSnapshot; suspended: boolean;
  onObservation(snapshot: WorkflowSnapshot): void; onOpen(): void; onDismiss(): void;
}) {
  const { client, authStore, isForeground, mode, workflowSocketRevision } = useCoCo();
  const revision = useRef(authStore.getRevision()).current;
  const [failed, setFailed] = useState(false), [observedAt, setObservedAt] = useState<number | null>(null);
  const observer = useRef<ReturnType<typeof followWorkflow> | null>(null);
  const latest = useRef(snapshot); latest.current = snapshot;
  const publish = useRef(onObservation); publish.current = onObservation;
  useEffect(() => {
    if (!client || suspended || !isForeground || mode === 'live' && !authStore.hasToken('console')) return;
    const owned = followWorkflow({
      initial: latest.current,
      current: () => authStore.getRevision() === revision,
      read: (taskId, signal) => client.getWorkflow(taskId, signal),
      onObservation: result => { setFailed(false); setObservedAt(Date.now()); publish.current(result); },
      onUnavailable: () => setFailed(true),
    });
    observer.current = owned;
    return () => { owned.stop(); if (observer.current === owned) observer.current = null; };
  }, [client, suspended, isForeground, mode, authStore, revision]);
  useEffect(() => {
    if (workflowSocketRevision > 0) observer.current?.refresh();
  }, [workflowSocketRevision]);
  const status = snapshot.task.status;
  const label = status === 'succeeded' ? 'Task finished' : status === 'failed' ? 'Task failed'
    : status === 'uncertain' ? 'Task needs review' : status === 'cancelled' ? 'Task cancelled'
    : status === 'admitted' ? 'Task waiting' : 'Task running';
  return <View style={styles.root}>
    <Pressable style={styles.open} accessibilityRole="button" accessibilityLabel="Open followed workflow" onPress={onOpen}>
      <Text accessibilityLiveRegion="polite" numberOfLines={1} style={styles.label}>{label} · {snapshot.completed_steps}/{snapshot.total_steps} steps</Text>
      <Text numberOfLines={1} style={styles.caption}>{snapshot.task.task_id} · {failed ? 'Updates unavailable; saved state shown'
        : !isForeground ? 'Updates paused' : suspended ? 'Following in Workflows'
        : observedAt ? `Last read ${new Date(observedAt).toLocaleTimeString()}` : 'Saved task state'}</Text>
    </Pressable>
    {failed && !suspended ? <Pressable style={styles.button} disabled={!isForeground} accessibilityRole="button" onPress={() => observer.current?.refresh()}><Text style={styles.action}>Refresh</Text></Pressable> : null}
    <Pressable style={styles.button} accessibilityRole="button" accessibilityLabel="Stop following this workflow" onPress={onDismiss}><Text style={styles.action}>Unfollow</Text></Pressable>
  </View>;
}
const styles = StyleSheet.create({
  root: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md,
    backgroundColor: colors.accentSoft, borderBottomWidth: 1, borderBottomColor: colors.borderLight },
  open: { flex: 1, minHeight: MIN_TOUCH_TARGET, justifyContent: 'center', paddingVertical: spacing.xs },
  label: { fontSize: 12, fontWeight: '700', color: colors.textPrimary }, caption: { fontSize: 10, color: colors.textSecondary },
  button: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center' }, action: { fontSize: 12, color: colors.accentDark },
});
