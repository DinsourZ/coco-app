import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { activeSentinelNotices, type SentinelNoticeFeed } from '@coco/protocol';
import { useCoCo } from '../context/CoCoContext';
import { colors, MIN_TOUCH_TARGET, radii, spacing } from '../theme/tokens';

export function DeviceAlertStrip({ onOpenDevice }: { onOpenDevice: (deviceId: string) => void }) {
  const { client, authRevision, mode } = useCoCo();
  const scope = useRef({ client, authRevision, mode, version: 0 });
  if (scope.current.client !== client || scope.current.authRevision !== authRevision || scope.current.mode !== mode) {
    scope.current = { client, authRevision, mode, version: scope.current.version + 1 };
  }
  return <AlertsForSession key={scope.current.version} onOpenDevice={onOpenDevice} />;
}

function AlertsForSession({ onOpenDevice }: { onOpenDevice: (deviceId: string) => void }) {
  const { client, mode, authStore, isForeground, devices } = useCoCo();
  const [enabled, setEnabled] = useState(false), [expanded, setExpanded] = useState(false);
  const [feed, setFeed] = useState<SentinelNoticeFeed | null>(null);
  const [failed, setFailed] = useState(false), [loading, setLoading] = useState(false);
  const [reload, setReload] = useState(0), [observedAt, setObservedAt] = useState<number | null>(null);
  const generation = useRef(authStore.getRevision()).current;
  const ready = Boolean(client && (mode === 'mock' || authStore.hasToken('console')));
  const current = () => generation === authStore.getRevision();

  useEffect(() => {
    if (!client || !enabled || !ready || !isForeground) return;
    let departed = false, active: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      if (departed || !current()) return;
      const controller = new AbortController(); active = controller; setLoading(true);
      let deadline: ReturnType<typeof setTimeout> | undefined;
      try {
        const result = await Promise.race([client!.sentinelNotifications(controller.signal), new Promise<never>((_, reject) => {
          deadline = setTimeout(() => { controller.abort(); reject(new Error('Alert read timed out')); }, 10000);
        })]);
        if (departed || !current() || controller.signal.aborted) return;
        setFeed(result); setObservedAt(Date.now()); setFailed(false);
      } catch {
        if (!departed && current()) setFailed(true);
      } finally {
        clearTimeout(deadline);
        if (active === controller) active = null;
        if (!departed && current()) {
          setLoading(false); timer = setTimeout(() => void refresh(), 15000);
        }
      }
    }
    void refresh();
    return () => { departed = true; clearTimeout(timer); active?.abort(); };
  }, [client, enabled, ready, isForeground, reload, authStore, generation]);

  const notices = feed ? activeSentinelNotices(feed) : [];
  const toggle = () => {
    if (!current()) return;
    setEnabled(value => !value); setFeed(null); setObservedAt(null); setFailed(false); setLoading(false); setExpanded(false);
  };
  return <View style={styles.root}>
    <View style={styles.row}>
      {!enabled ? <Pressable style={styles.button} accessibilityRole="button" disabled={!ready} onPress={toggle}>
        <Text style={styles.buttonText}>Enable device alerts</Text>
      </Pressable> : <>
        <Pressable style={styles.button} accessibilityRole="button" accessibilityState={{ expanded }}
          onPress={() => { if (current()) setExpanded(value => !value); }}>
          <Text style={styles.buttonText}>{failed ? 'Device alerts unavailable' : !feed ? 'Reading device alerts'
            : feed.state === 'NO_STORAGE' ? 'Alert storage not configured' : `${notices.length} active device alert${notices.length === 1 ? '' : 's'}`}</Text>
        </Pressable>
        {loading ? <ActivityIndicator size="small" color={colors.accent} /> : null}
        <Pressable style={styles.button} accessibilityRole="button" onPress={toggle}>
          <Text style={styles.muted}>Pause</Text>
        </Pressable>
      </>}
    </View>
    {enabled && expanded ? <View style={styles.panel}>
      <View style={styles.row}>
        <Text style={styles.caption}>{observedAt ? `Last read ${new Date(observedAt).toLocaleTimeString()}` : 'No successful observation yet'} · foreground only</Text>
        <Pressable style={styles.button} accessibilityRole="button" disabled={!ready || !isForeground || loading}
          onPress={() => setReload(value => value + 1)}><Text style={styles.buttonText}>Refresh</Text></Pressable>
      </View>
      {failed ? <Text style={styles.caption}>Showing the last successful observation. Unavailable data does not mean devices are healthy.</Text> : null}
      <ScrollView style={styles.list} nestedScrollEnabled>
        {notices.slice(0, 20).map(event => <View style={styles.notice} key={JSON.stringify([event.device_id, event.event_id])}>
          <Text style={[styles.severity, { color: event.severity === 'CRITICAL' ? colors.dangerDark : colors.warning }]}>{event.severity} · {event.device_id}</Text>
          <Text style={styles.summary} numberOfLines={3}>{event.summary}</Text>
          <Text style={styles.caption}>{event.rule_id} · occurrence {event.occurrence_count} · {new Date(event.last_seen_at * 1000).toLocaleString()}</Text>
          <Pressable style={styles.button} accessibilityRole="button" disabled={!devices.some(device => device.device_id === event.device_id)}
            onPress={() => { if (current()) onOpenDevice(event.device_id); }}><Text style={styles.buttonText}>Open device</Text></Pressable>
        </View>)}
        {feed?.state === 'READY' && !failed && notices.length === 0 ? <Text style={styles.caption}>No active alerts in the retained feed.</Text> : null}
        {notices.length > 20 ? <Text style={styles.caption}>Showing the 20 most urgent retained alerts. Open Devices for its event timeline.</Text> : null}
      </ScrollView>
    </View> : null}
  </View>;
}

const styles = StyleSheet.create({
  root: { backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.borderLight, paddingHorizontal: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, flexWrap: 'wrap' },
  button: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center', paddingHorizontal: spacing.xs },
  buttonText: { fontSize: 12, color: colors.accentDark, fontWeight: '700' },
  muted: { color: colors.textMuted, fontSize: 12 },
  caption: { color: colors.textMuted, fontSize: 11 },
  panel: { gap: spacing.sm, paddingBottom: spacing.sm },
  list: { maxHeight: 180 },
  notice: { padding: spacing.sm, marginBottom: spacing.xs, gap: spacing.xs, borderRadius: radii.sm, backgroundColor: colors.surfaceAlt },
  severity: { fontSize: 12, fontWeight: '800' },
  summary: { fontSize: 13, color: colors.textPrimary },
});
