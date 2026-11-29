import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { InboxSource, NotificationInboxView } from '@coco/protocol';
import { useCoCo } from '../context/CoCoContext';
import { observeInbox } from '../notifications/inboxObserver';
import { colors, MIN_TOUCH_TARGET, radii, spacing } from '../theme/tokens';

export type InboxDestination = { kind: 'approvals' } | { kind: 'device'; deviceId: string } | { kind: 'workflow'; taskId: string };

export function NotificationInbox({ onOpen }: { onOpen(destination: InboxDestination): void }) {
  const { client, mode, authRevision } = useCoCo();
  const scope = useRef({ client, mode, authRevision, version: 0 });
  if (scope.current.client !== client || scope.current.mode !== mode || scope.current.authRevision !== authRevision) {
    scope.current = { client, mode, authRevision, version: scope.current.version + 1 };
  }
  const version = scope.current.version;
  return <ScopedInbox key={version} onOpen={onOpen} scopeCurrent={() => scope.current.version === version} />;
}

function ScopedInbox({ onOpen, scopeCurrent }: { onOpen(destination: InboxDestination): void; scopeCurrent(): boolean }) {
  const { client, mode, authStore, isForeground, devices } = useCoCo();
  const [open, setOpen] = useState(false), [monitor, setMonitor] = useState(false);
  const [view, setView] = useState<NotificationInboxView | null>(null), [failed, setFailed] = useState(false);
  const [observedAt, setObservedAt] = useState<number | null>(null), [now, setNow] = useState(performance.now());
  const observedMono = useRef(now);
  const generation = useRef(authStore.getRevision()).current;
  const scope = useRef(scopeCurrent); scope.current = scopeCurrent;
  const monitoring = useRef(monitor); monitoring.current = monitor;
  const observer = useRef<ReturnType<typeof observeInbox> | null>(null);
  const ready = Boolean(client && (mode === 'mock' || authStore.hasToken('console')));
  const observing = ready && isForeground && (open || monitor);
  const current = () => scope.current() && authStore.getRevision() === generation;
  useEffect(() => {
    if (!observing || !client) return;
    const owned = observeInbox({
      read: signal => client.mobilePushDigest(signal), current,
      monitor: () => monitoring.current,
      onObservation: next => {
        observedMono.current = performance.now(); setNow(observedMono.current);
        setView(next); setFailed(false); setObservedAt(Date.now());
      },
      onUnavailable: () => setFailed(true),
    });
    observer.current = owned;
    return () => { owned.stop(); if (observer.current === owned) observer.current = null; };
  }, [client, observing, authStore, generation]);
  useEffect(() => { if (monitor) observer.current?.refresh(); }, [monitor]);
  useEffect(() => {
    if (!open || !isForeground) return;
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, [open, isForeground]);
  const navigate = (destination: InboxDestination) => {
    if (!current() || !isForeground) return;
    setOpen(false); onOpen(destination);
  };
  const sourceNote = (source: InboxSource) => {
    const status = view?.sources[source];
    return status === 'AVAILABLE' ? null : <Text style={styles.warning}>{status === 'UNAVAILABLE' ? 'This source is unavailable; the list may be incomplete.'
      : status === 'UNCONFIGURED' ? 'This source is not configured.' : 'Source coverage is unconfirmed on this server.'}</Text>;
  };
  const count = view ? view.approvals.length + view.critical.length + view.workflows.length : 0;
  const expired = (expiresAt: number) => !view || (expiresAt - view.generatedAt) * 1000 <= Math.max(0, now - observedMono.current);
  return <View style={styles.root}>
    <View style={styles.row}>
      <Pressable style={styles.button} accessibilityRole="button" accessibilityState={{ expanded: open }} disabled={!ready}
        onPress={() => { if (current()) setOpen(value => !value); }}>
        <Text style={styles.action}>{mode === 'mock' ? 'Sample notifications' : 'Notifications'}{view ? ` · ${count} retained` : ''}{monitor ? ' · monitoring' : ''}</Text>
      </Pressable>
      {open ? <Pressable style={styles.button} accessibilityRole="button" disabled={!observing} onPress={() => observer.current?.refresh()}><Text style={styles.action}>Refresh</Text></Pressable> : null}
    </View>
    {open ? <View style={styles.panel}>
      <Text style={styles.caption}>{observedAt ? `Last read ${new Date(observedAt).toLocaleTimeString()}` : 'No successful observation yet'}{!isForeground ? ' · paused' : ''}</Text>
      <Pressable style={styles.button} accessibilityRole="switch" accessibilityState={{ checked: monitor }} onPress={() => { if (current()) setMonitor(value => !value); }}>
        <Text style={styles.action}>{monitor ? '☑' : '☐'} Keep checking while CoCo is open</Text>
      </Pressable>
      {failed ? <Text accessibilityLiveRegion="polite" style={styles.warning}>Notifications unavailable. Any displayed records are from the last read; they do not confirm current state.</Text> : null}
      <ScrollView style={styles.list} nestedScrollEnabled>
        <Text style={styles.heading}>Your pending requests</Text>
        {sourceNote('approvals')}
        {view?.approvals.map(item => <View style={styles.item} key={item.id}>
          <Text style={styles.text}>{item.tool} · {item.id}</Text>
          <Text style={styles.caption}>{expired(item.expiresAt) ? 'Expired since this observation; refresh the list.' : `Expires ${new Date(item.expiresAt * 1000).toLocaleTimeString()}`}</Text>
          <Pressable style={styles.button} disabled={expired(item.expiresAt)} onPress={() => navigate({ kind: 'approvals' })}><Text style={styles.action}>Open requests</Text></Pressable>
        </View>)}
        {view?.sources.approvals === 'AVAILABLE' && view.approvals.length === 0 ? <Text style={styles.caption}>No pending requests in this retained observation.</Text> : null}
        {view?.approvalsHaveMore ? <Text style={styles.caption}>More requests may be retained. Open Approvals for the current list.</Text> : null}
        <Text style={styles.heading}>Critical device alerts</Text>
        {sourceNote('sentinel')}
        {view?.critical.map(item => <View style={styles.item} key={JSON.stringify([item.deviceId, item.eventId, item.rule])}>
          <Text style={styles.text}>{item.deviceId} · {item.rule}</Text>
          <Text style={styles.caption}>Last seen {new Date(item.lastSeenAt * 1000).toLocaleString()}</Text>
          <Pressable style={styles.button} disabled={!devices.some(device => device.device_id === item.deviceId)} onPress={() => navigate({ kind: 'device', deviceId: item.deviceId })}><Text style={styles.action}>Open device</Text></Pressable>
        </View>)}
        {view?.sources.sentinel === 'AVAILABLE' && view.critical.length === 0 ? <Text style={styles.caption}>No critical alerts in this retained observation.</Text> : null}
        <Text style={styles.heading}>Recently ended tasks</Text>
        {sourceNote('workflows')}
        {view?.workflows.map(item => <View style={styles.item} key={item.id}>
          <Text style={styles.text}>{item.status === 'uncertain' ? 'Needs review' : item.status === 'succeeded' ? 'Finished' : item.status === 'failed' ? 'Failed' : 'Cancelled'} · {item.id}</Text>
          <Text style={styles.caption}>{new Date(item.updatedAt * 1000).toLocaleString()}</Text>
          <Pressable style={styles.button} onPress={() => navigate({ kind: 'workflow', taskId: item.id })}><Text style={styles.action}>Open task</Text></Pressable>
        </View>)}
        {view?.sources.workflows === 'AVAILABLE' && view.workflows.length === 0 ? <Text style={styles.caption}>No ended tasks in this retained observation.</Text> : null}
      </ScrollView>
      <Text style={styles.caption}>A bounded foreground summary. Opening a record does not approve, resume or replay it. Phone background push delivery is configured separately.</Text>
    </View> : null}
  </View>;
}
const styles = StyleSheet.create({
  root: { backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.borderLight, paddingHorizontal: spacing.md },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  button: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center', paddingHorizontal: spacing.xs },
  action: { color: colors.accentDark, fontSize: 12, fontWeight: '600' }, panel: { gap: spacing.xs, paddingBottom: spacing.sm },
  list: { maxHeight: 260 }, heading: { color: colors.textPrimary, fontSize: 13, fontWeight: '700', marginTop: spacing.sm },
  item: { backgroundColor: colors.surfaceAlt, padding: spacing.sm, borderRadius: radii.sm, marginTop: spacing.xs },
  text: { color: colors.textPrimary, fontSize: 12 }, caption: { color: colors.textSecondary, fontSize: 11 }, warning: { color: colors.warning, fontSize: 12 },
});
