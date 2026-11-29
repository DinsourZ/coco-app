import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { WorkflowSnapshot } from '@coco/protocol';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { EmergencyStopBar } from '../components/EmergencyStopBar';
import { DeviceAlertStrip } from '../components/DeviceAlertStrip';
import { WorkflowActivityStrip } from '../components/WorkflowActivityStrip';
import { NotificationInbox, type InboxDestination } from '../components/NotificationInbox';
import { useCoCo } from '../context/CoCoContext';
import { ApprovalsScreen } from '../screens/ApprovalsScreen';
import { ChatScreen } from '../screens/ChatScreen';
import { DevicesScreen } from '../screens/DevicesScreen';
import { PairingScreen } from '../screens/PairingScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { WorkflowsScreen } from '../screens/WorkflowsScreen';
import { colors, MIN_TOUCH_TARGET, spacing } from '../theme/tokens';

export type AppTab = 'chat' | 'workflows' | 'approvals' | 'devices' | 'pairing' | 'settings';

const TABS: ReadonlyArray<{ id: AppTab; label: string }> = [
  { id: 'chat', label: 'Chat' },
  { id: 'workflows', label: 'Workflows' },
  { id: 'approvals', label: 'Approvals' },
  { id: 'devices', label: 'Devices' },
  { id: 'pairing', label: 'Pairing' },
  { id: 'settings', label: 'Settings' },
];

export function AppNavigator() {
  const [activeTab, setActiveTab] = useState<AppTab>('chat');
  const { setSelectedDeviceId, client, authStore, mode, authRevision } = useCoCo();
  const revision = authStore.getRevision();
  const connection = useRef(client); connection.current = client;
  const [followed, setFollowed] = useState<{ client: typeof client; mode: typeof mode; revision: number; snapshot: WorkflowSnapshot } | null>(null);
  const [workflowOpen, setWorkflowOpen] = useState(0);
  const [workflowDestination, setWorkflowDestination] = useState<{ client: typeof client; revision: number; id: string } | null>(null);
  const destinationId = workflowDestination?.client === client && workflowDestination.revision === revision ? workflowDestination.id : null;
  const snapshot = followed?.client === client && followed.mode === mode && followed.revision === revision ? followed.snapshot : null;
  useEffect(() => {
    setFollowed(value => value?.client === client && value.mode === mode && value.revision === revision ? value : null);
    setWorkflowDestination(value => value?.client === client && value.revision === revision ? value : null);
  }, [client, mode, revision]);
  const watch = useCallback((snapshot: WorkflowSnapshot) => {
    if (connection.current === client && authStore.getRevision() === revision) setFollowed({ client, mode, revision, snapshot });
  }, [client, mode, authStore, revision]);
  const observe = useCallback((snapshot: WorkflowSnapshot) => {
    if (connection.current !== client || authStore.getRevision() !== revision) return;
    setFollowed(value => value?.client === client && value.revision === revision && value.snapshot.task.task_id === snapshot.task.task_id
      ? { ...value, snapshot } : value);
  }, [client, authStore, revision]);
  const openInboxRecord = (destination: InboxDestination) => {
    if (connection.current !== client || authStore.getRevision() !== revision) return;
    if (destination.kind === 'workflow') {
      setWorkflowDestination({ client, revision, id: destination.taskId });
      setWorkflowOpen(value => value + 1); setActiveTab('workflows');
    } else if (destination.kind === 'device') { setSelectedDeviceId(destination.deviceId); setActiveTab('devices'); }
    else setActiveTab('approvals');
  };

  return (
    <View style={styles.root}>
      <ConnectionBanner />
      <EmergencyStopBar />
      <NotificationInbox onOpen={openInboxRecord} />
      <DeviceAlertStrip onOpenDevice={deviceId => { setSelectedDeviceId(deviceId); setActiveTab('devices'); }} />
      {snapshot ? <WorkflowActivityStrip key={`${authRevision}:${mode}:${snapshot.task.task_id}`} snapshot={snapshot} suspended={activeTab === 'workflows'}
        onObservation={observe} onOpen={() => {
          if (connection.current === client && authStore.getRevision() === revision) {
            setWorkflowDestination({ client, revision, id: snapshot.task.task_id });
            setWorkflowOpen(value => value + 1); setActiveTab('workflows');
          }
        }} onDismiss={() => {
          if (connection.current === client && authStore.getRevision() === revision) setFollowed(null);
        }} /> : null}

      <View style={styles.body}>
        {activeTab === 'chat' ? <ChatScreen /> : null}
        {activeTab === 'workflows' ? <WorkflowsScreen key={workflowOpen} initialWorkflow={snapshot} initialTaskId={destinationId}
          watchedTaskId={snapshot?.task.task_id ?? null} onWatch={watch} onObservation={observe} /> : null}
        {activeTab === 'approvals' ? <ApprovalsScreen /> : null}
        {activeTab === 'devices' ? <DevicesScreen /> : null}
        {activeTab === 'pairing' ? <PairingScreen /> : null}
        {activeTab === 'settings' ? <SettingsScreen /> : null}
      </View>

      <View style={styles.tabBar} accessibilityRole="tablist">
        {TABS.map((tab) => {
          const active = tab.id === activeTab;
          return (
            <Pressable
              key={tab.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={[styles.tabItem, active && styles.tabItemActive]}
              onPress={() => setActiveTab(tab.id)}
            >
              <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  body: {
    flex: 1,
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.xs,
  },
  tabItem: {
    flex: 1,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
  },
  tabItemActive: {
    backgroundColor: colors.accentSoft,
  },
  tabLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  tabLabelActive: {
    color: colors.accentDark,
  },
});
