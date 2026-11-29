import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { operatorErrorMessage } from '@coco/api-client';
import type { OwnedTaskHistory } from '@coco/protocol';
import { useCoCo } from '../context/CoCoContext';
import { TaskToolTrace } from './TaskToolTrace';
import { colors, MIN_TOUCH_TARGET, radii, spacing } from '../theme/tokens';

export function TaskHistoryPanel() {
  const { client, mode, authRevision } = useCoCo();
  const scope = useRef({ client, mode, authRevision, version: 0 });
  if (scope.current.client !== client || scope.current.mode !== mode || scope.current.authRevision !== authRevision) {
    scope.current = { client, mode, authRevision, version: scope.current.version + 1 };
  }
  const version = scope.current.version;
  return <ScopedHistory key={version} scopeCurrent={() => scope.current.version === version} />;
}

function ScopedHistory({ scopeCurrent }: { scopeCurrent(): boolean }) {
  const { client, mode, authStore, isForeground } = useCoCo();
  const [open, setOpen] = useState(false), [reload, setReload] = useState(0), [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<OwnedTaskHistory | null>(null), [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null), [filter, setFilter] = useState<'all' | 'active' | 'review'>('all');
  const revision = useRef(authStore.getRevision()).current;
  const scope = useRef(scopeCurrent); scope.current = scopeCurrent;
  const ready = Boolean(client && (mode === 'mock' || authStore.hasToken('console')));
  useEffect(() => {
    if (!open || !ready || !isForeground || !client) return;
    const controller = new AbortController(); let departed = false, timedOut = false;
    const current = () => !departed && scope.current() && authStore.getRevision() === revision;
    setBusy(true); setError(null);
    const timer = setTimeout(() => {
      timedOut = true; controller.abort();
      if (current()) setError('Task history timed out. Any displayed records are from the last read.');
    }, 10000);
    void client.ownedTaskHistory(controller.signal).then(result => {
      if (current() && !controller.signal.aborted) setHistory(result);
    }).catch(err => {
      if (current() && !controller.signal.aborted) setError(operatorErrorMessage(err, 'Task history unavailable.'));
    }).finally(() => {
      clearTimeout(timer);
      if (current()) { setBusy(false); if (timedOut) setError('Task history timed out. Any displayed records are from the last read.'); }
    });
    return () => { departed = true; clearTimeout(timer); controller.abort(); };
  }, [client, open, ready, isForeground, reload, authStore, revision]);
  const requests = history?.tasks.filter(task => task.kind === 'chat') ?? [];
  const rows = requests.filter(task => filter === 'all' || (filter === 'active' ? ['admitted', 'running'].includes(task.status) : ['uncertain', 'failed'].includes(task.status)));
  const selected = requests.find(task => task.id === selectedId);
  return <View style={styles.root}>
    <Pressable style={styles.button} accessibilityRole="button" accessibilityState={{ expanded: open }} disabled={!ready}
      onPress={() => { if (scope.current() && authStore.getRevision() === revision) setOpen(value => !value); }}><Text style={styles.action}>{open ? 'Close AI request history' : 'AI request history'}</Text></Pressable>
    {open ? <>
      <Text style={styles.caption}>{mode === 'mock' ? 'Synthetic history fixture. ' : ''}Chat requests from the current account's latest 20 retained tasks. Workflow tasks are shown separately below.</Text>
      <View style={styles.row}>
        {(['all', 'active', 'review'] as const).map(value => <Pressable key={value} style={styles.button} onPress={() => setFilter(value)} accessibilityRole="button" accessibilityState={{ selected: filter === value }}>
          <Text style={styles.action}>{filter === value ? '● ' : ''}{value === 'all' ? 'All' : value === 'active' ? 'Active' : 'Needs attention'}</Text></Pressable>)}
        <Pressable style={styles.button} disabled={busy || !isForeground} onPress={() => setReload(value => value + 1)}><Text style={styles.action}>Refresh</Text></Pressable>
        {busy ? <ActivityIndicator size="small" color={colors.accent} /> : null}
      </View>
      {error ? <Text style={styles.warning}>{error}{history ? ' Showing the previous observation.' : ''}</Text> : null}
      {history && !history.configured ? <Text style={styles.caption}>Task storage is process-local; records can disappear after a service restart.</Text> : null}
      {rows.map(task => <Pressable key={task.id} style={styles.item} onPress={() => setSelectedId(value => value === task.id ? null : task.id)} accessibilityRole="button" accessibilityState={{ selected: selectedId === task.id }}>
        <Text style={styles.text}>{task.status === 'uncertain' ? 'Outcome unconfirmed' : task.status} · {task.id}</Text>
        <Text style={styles.caption}>{task.summary} · {new Date(task.updatedAt * 1000).toLocaleString()}</Text>
      </Pressable>)}
      {history && rows.length === 0 ? <Text style={styles.caption}>No matching chat requests in this retained window. Missing records do not prove a request or effect never occurred.</Text> : null}
      {selected ? <View style={styles.detail}>
        <Text selectable style={styles.text}>{selected.id} · {selected.status}</Text>
        <Text style={styles.caption}>Created {new Date(selected.createdAt * 1000).toLocaleString()}</Text>
        {selected.parentId ? <Text selectable style={styles.caption}>Parent task {selected.parentId}</Text> : null}
        {selected.errorCategory ? <Text style={styles.warning}>{selected.errorCategory}</Text> : null}
        {selected.resultSummary ? <Text selectable style={styles.text}>{selected.resultSummary}</Text> : null}
        <Text style={styles.caption}>This is a bounded saved observation, not the full conversation or proof of physical effects. Inspect pending approvals and device state before issuing a new request.</Text>
        <TaskToolTrace key={selected.id} taskId={selected.id} />
      </View> : null}
    </> : null}
  </View>;
}
const styles = StyleSheet.create({
  root: { padding: spacing.md, gap: spacing.xs, backgroundColor: colors.surface, borderRadius: radii.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'center' },
  button: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center', paddingHorizontal: spacing.xs },
  action: { color: colors.accentDark, fontSize: 12, fontWeight: '600' }, caption: { color: colors.textSecondary, fontSize: 11 },
  text: { color: colors.textPrimary, fontSize: 12 }, warning: { color: colors.warning, fontSize: 12 },
  item: { padding: spacing.sm, backgroundColor: colors.surfaceAlt, borderRadius: radii.sm }, detail: { gap: spacing.sm, padding: spacing.sm },
});
