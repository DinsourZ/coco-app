import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { operatorErrorMessage } from '@coco/api-client';
import {
  advanceAecFrontendReport,
  classifySpeechDelivery,
  readControlContext,
  receiveAecFrontendReport,
  type DeviceCredential,
  type DeviceInfo,
  type DeviceOnboardingSnapshot,
  type DeviceOtaReadinessSummary,
  type DevicePkiCertificateSummary,
  type DeviceSpeakerStatus,
  type DeviceVoiceHealth,
  type InteractionPresetId,
  type IssuedDeviceCredential,
  type SentinelRuleNotice,
  type TimedAecFrontendReport,
  type UnifiedTimelineItem,
} from '@coco/protocol';
import { StatusBadge } from '../components/StatusBadge';
import { useCoCo } from '../context/CoCoContext';
import { colors, MIN_TOUCH_TARGET, radii, spacing } from '../theme/tokens';

export function DevicesScreen() {
  const {
    client,
    mode,
    authStore,
    authRevision,
    devices,
    devicesLoading,
    devicesError,
    refreshDevices,
    selectedDeviceId,
    setSelectedDeviceId,
    triggerEmergencyStop,
  } = useCoCo();

  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Device Credential Lifecycle state (metadata + memory-only one-time rotated token)
  const [credentials, setCredentials] = useState<DeviceCredential[]>([]);
  const [credsLoading, setCredsLoading] = useState(false);
  const [credsError, setCredsError] = useState<string | null>(null);
  const [issuedCred, setIssuedCred] = useState<IssuedDeviceCredential | null>(null);
  const [confirmCredAction, setConfirmCredAction] = useState<{
    action: 'rotate' | 'revoke';
    deviceId: string;
  } | null>(null);
  const [credCopied, setCredCopied] = useState(false);

  // Governance, OTA Readiness, PKI & Unified Timeline state
  const [govOpen, setGovOpen] = useState(false);
  const [govLoading, setGovLoading] = useState(false);
  const [otaReadiness, setOtaReadiness] = useState<DeviceOtaReadinessSummary | null>(null);
  const [otaReadinessError, setOtaReadinessError] = useState<string | null>(null);
  const [onboardingSnap, setOnboardingSnap] = useState<DeviceOnboardingSnapshot | null>(null);
  const [pkiCerts, setPkiCerts] = useState<DevicePkiCertificateSummary[]>([]);
  const [timelineItems, setTimelineItems] = useState<UnifiedTimelineItem[]>([]);
  const [timelineUnread, setTimelineUnread] = useState(0);
  const [sentinelNotices, setSentinelNotices] = useState<SentinelRuleNotice[]>([]);
  const [syncedReceiptKeys, setSyncedReceiptKeys] = useState<Set<string>>(new Set());
  const [voiceHealth, setVoiceHealth] = useState<DeviceVoiceHealth | null>(null);
  const [timedAec, setTimedAec] = useState<TimedAecFrontendReport | null>(null);
  const [speakerByDevice, setSpeakerByDevice] = useState<Record<string, DeviceSpeakerStatus>>({});

  const sampleClock = () => ({
    wallMs: Date.now(),
    monotonicMs: typeof performance !== 'undefined' ? performance.now() : Date.now(),
  });

  const makeRuleKey = (ev: SentinelRuleNotice) =>
    JSON.stringify([ev.device_id, ev.event_id, ev.occurrence_count, ev.status]);

  const loadGovernance = useCallback(async () => {
    if (!client) return;
    if (mode === 'live' && !authStore.hasToken('console')) return;
    setGovLoading(true);
    const requestedAt = sampleClock();
    let nextOtaError: string | null = null;
    try {
      const [tl, pki, ota, notices, receipts, vh, ob] = await Promise.all([
        client.deviceTimeline({ deviceId: selectedDeviceId, limit: 25 }).catch(() => null),
        client.devicePkiCertificates(selectedDeviceId ?? undefined).catch(() => null),
        selectedDeviceId
          ? client.deviceOtaReadiness(selectedDeviceId, 'stable').catch((err: unknown) => {
              nextOtaError = operatorErrorMessage(err, 'OTA readiness check unavailable.');
              return null;
            })
          : Promise.resolve(null),
        client.sentinelNotifications().catch(() => null),
        client.sentinelNoticeReceipts().catch(() => null),
        selectedDeviceId
          ? client.deviceVoiceHealth(selectedDeviceId).catch(() => null)
          : Promise.resolve(null),
        selectedDeviceId
          ? client.deviceOnboarding(selectedDeviceId).catch(() => null)
          : Promise.resolve(null),
      ]);
      const receivedAt = sampleClock();
      setTimelineItems(tl?.items ?? []);
      setTimelineUnread(tl?.unacknowledged_count ?? 0);
      setPkiCerts(pki?.certificates ?? []);
      setOtaReadiness(ota);
      setOtaReadinessError(nextOtaError);
      setSentinelNotices(notices?.events ?? []);
      setSyncedReceiptKeys(new Set(receipts?.keys ?? []));
      setVoiceHealth(vh);
      setOnboardingSnap(ob);
      setTimedAec(
        vh ? receiveAecFrontendReport(vh.voice.aec_frontend, requestedAt, receivedAt) : null,
      );
    } finally {
      setGovLoading(false);
    }
  }, [client, mode, authStore, selectedDeviceId]);

  useEffect(() => {
    if (!govOpen || !timedAec || timedAec.current.freshness !== 'REPORTED') return;
    const timer = setInterval(() => {
      setTimedAec((prev) => (prev ? advanceAecFrontendReport(prev, sampleClock()) : null));
    }, 1000);
    return () => clearInterval(timer);
  }, [govOpen, timedAec?.requestedAt]);

  useEffect(() => {
    if (govOpen) {
      void loadGovernance();
    }
  }, [govOpen, loadGovernance, authRevision, mode]);

  const handleAckTimeline = async (notificationId: string) => {
    if (!client) return;
    try {
      await client.acknowledgeTimeline([notificationId]);
      await loadGovernance();
    } catch (err) {
      setActionError(operatorErrorMessage(err, 'Failed to acknowledge timeline item.'));
    }
  };

  const handleSyncNoticeReceipts = async () => {
    if (!client) return;
    try {
      const nextKeys = [
        ...syncedReceiptKeys,
        ...sentinelNotices.map((ev) => makeRuleKey(ev)),
      ];
      const saved = await client.saveSentinelNoticeReceipts(nextKeys);
      setSyncedReceiptKeys(new Set(saved.keys));
      setActionNotice(`Synced ${saved.keys.length} Sentinel notice receipt(s) on server.`);
    } catch (err) {
      setActionError(operatorErrorMessage(err, 'Failed to sync Sentinel notice receipts.'));
    }
  };

  const loadCredentials = useCallback(async () => {
    if (!client) return;
    if (mode === 'live' && !authStore.hasToken('console')) {
      setCredentials([]);
      return;
    }
    setCredsLoading(true);
    try {
      const resp = await client.deviceCredentials();
      setCredentials(resp.credentials);
      setCredsError(null);
    } catch (err) {
      setCredsError(operatorErrorMessage(err, 'Could not load device credential metadata.'));
    } finally {
      setCredsLoading(false);
    }
  }, [client, mode, authStore]);

  // Security invariant: clear any one-time rotated token whenever auth changes or view unmounts.
  useEffect(() => {
    setIssuedCred(null);
    setConfirmCredAction(null);
    setCredCopied(false);
    void loadCredentials();
    return () => {
      setIssuedCred(null);
    };
  }, [loadCredentials, authRevision, mode]);

  const loadSpeakerStatuses = useCallback(async () => {
    if (!client || devices.length === 0) {
      setSpeakerByDevice({});
      return;
    }
    if (mode === 'live' && !authStore.hasToken('console')) {
      setSpeakerByDevice({});
      return;
    }
    const entries = await Promise.all(
      devices.map(async (dev) => {
        try {
          const st = await client.deviceSpeakerStatus(dev.device_id);
          return [dev.device_id, st] as const;
        } catch {
          return null;
        }
      }),
    );
    const next: Record<string, DeviceSpeakerStatus> = {};
    for (const entry of entries) {
      if (entry) next[entry[0]] = entry[1];
    }
    setSpeakerByDevice(next);
  }, [client, devices, mode, authStore]);

  useEffect(() => {
    void loadSpeakerStatuses();
  }, [loadSpeakerStatuses, authRevision]);

  const sendSafeDeviceAction = async (
    device: DeviceInfo,
    label: string,
    fn: () => Promise<unknown>,
  ) => {
    setActionBusy(`${device.device_id}:${label}`);
    setActionError(null);
    setActionNotice(null);
    try {
      await fn();
      setActionNotice(`${label} acknowledged by backend for ${device.device_id}.`);
      void refreshDevices();
      void loadSpeakerStatuses();
    } catch (err) {
      setActionError(operatorErrorMessage(err, `${label} failed.`));
    } finally {
      setActionBusy(null);
    }
  };

  const executeCredentialAction = async () => {
    if (!client || !confirmCredAction) return;
    const { action, deviceId } = confirmCredAction;
    setActionBusy(`cred:${deviceId}`);
    setCredsError(null);
    setCredCopied(false);
    try {
      if (action === 'rotate') {
        const result = await client.rotateDeviceCredential(deviceId);
        setIssuedCred(result);
        setActionNotice(
          `Rotated credential for ${deviceId} (v${result.credential.version}). Copy the one-time token now; it is never stored on disk.`,
        );
      } else {
        const result = await client.revokeDeviceCredential(deviceId);
        setActionNotice(
          `Revoked credential for ${deviceId} (disconnected=${String(result.disconnected)}).`,
        );
      }
      setConfirmCredAction(null);
      void loadCredentials();
    } catch (err) {
      setCredsError(operatorErrorMessage(err, `Failed to ${action} device credential.`));
    } finally {
      setActionBusy(null);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Devices ({devices.length})</Text>
        <Pressable
          style={styles.refreshBtn}
          onPress={() => {
            void refreshDevices();
            void loadCredentials();
          }}
        >
          <Text style={styles.refreshBtnText}>Refresh</Text>
        </Pressable>
      </View>

      {devicesLoading ? <ActivityIndicator color={colors.accent} /> : null}
      {devicesError ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{devicesError}</Text>
        </View>
      ) : null}
      {actionError ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{actionError}</Text>
        </View>
      ) : null}
      {actionNotice ? (
        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>{actionNotice}</Text>
        </View>
      ) : null}

      {devices.length === 0 && !devicesLoading ? (
        <View style={styles.card}>
          <Text style={styles.mutedText}>No devices reported by backend.</Text>
        </View>
      ) : null}

      {devices.map((device) => {
        const isSelected = device.device_id === selectedDeviceId;
        const controlCtx = readControlContext(device) ?? undefined;
        return (
          <View
            key={device.device_id}
            style={[styles.card, isSelected && styles.cardSelected]}
          >
            <View style={styles.rowBetween}>
              <Pressable
                style={styles.titleArea}
                onPress={() => setSelectedDeviceId(device.device_id)}
              >
                <Text style={styles.deviceId}>{device.device_id}</Text>
                <Text style={styles.metaText}>
                  fw {device.firmware ?? 'unknown'} · proto {device.protocol_version ?? '?'}
                  {device.simulation_mode ? ' · SIM' : ''}
                </Text>
              </Pressable>
              <View style={styles.badgeRow}>
                <StatusBadge
                  label={device.online ? 'ONLINE' : 'OFFLINE'}
                  tone={device.online ? 'success' : 'danger'}
                />
                {isSelected ? <StatusBadge label="TARGET" tone="accent" /> : null}
              </View>
            </View>

            <View style={styles.kvGrid}>
              <Text style={styles.kvText}>State: {device.state}</Text>
              <Text style={styles.kvText}>Lease: {device.lease_status ?? 'unknown'}</Text>
              <Text style={styles.kvText}>
                Display: {device.display?.visible ?? 'UNKNOWN'}
              </Text>
              <Text style={styles.kvText}>
                HW Verify: {device.hardware_verification ?? 'UNVERIFIED'}
              </Text>
              <Text style={styles.kvText}>
                Voice: {device.voice_state ?? 'n/a'}
              </Text>
              <Text style={styles.kvText}>
                Motion Fault: {device.motion_fault ?? 'none'}
              </Text>
            </View>

            {device.motion_recovery_required ? (
              <View style={styles.warnBox}>
                <Text style={styles.warnText}>
                  Boot STOP confirmation required before motion ({device.motion_recovery_reason ?? 'BOOT_CONFIRMATION_REQUIRED'}).
                </Text>
              </View>
            ) : null}

            <View style={styles.capRow}>
              {device.capabilities.map((cap) => (
                <StatusBadge key={cap} label={cap} tone="neutral" />
              ))}
            </View>

            {device.last_command_action ? (
              <Text style={styles.metaText}>
                Last cmd: {device.last_command_action} ({device.last_result_status ?? 'pending'})
              </Text>
            ) : null}

            <View style={styles.actionRow}>
              <Pressable
                style={[styles.btn, !device.online && styles.btnDisabled]}
                disabled={!device.online || !client || Boolean(actionBusy)}
                onPress={() =>
                  void sendSafeDeviceAction(device, 'Beep', () =>
                    client!.beep(device.device_id, controlCtx),
                  )
                }
              >
                <Text style={styles.btnText}>Beep</Text>
              </Pressable>
              <Pressable
                style={[styles.btn, !device.online && styles.btnDisabled]}
                disabled={!device.online || !client || Boolean(actionBusy)}
                onPress={() =>
                  void sendSafeDeviceAction(device, 'Face Happy', () =>
                    client!.face(device.device_id, 'happy', controlCtx),
                  )
                }
              >
                <Text style={styles.btnText}>Happy Face</Text>
              </Pressable>
              <Pressable
                style={styles.stopSmallBtn}
                onPress={() => void triggerEmergencyStop(device.device_id)}
              >
                <Text style={styles.stopSmallBtnText}>STOP</Text>
              </Pressable>
            </View>

            <View style={styles.actionRow}>
              {(
                [
                  ['greet', 'Greet'],
                  ['acknowledge', 'Ack'],
                  ['listening_focus', 'Listen Pose'],
                  ['thinking_pose', 'Think Pose'],
                  ['calm_sleep', 'Sleep Pose'],
                ] as ReadonlyArray<[InteractionPresetId, string]>
              ).map(([presetId, label]) => (
                <Pressable
                  key={presetId}
                  style={[
                    styles.btn,
                    (!device.online || !controlCtx) && styles.btnDisabled,
                  ]}
                  disabled={!device.online || !controlCtx || !client || Boolean(actionBusy)}
                  onPress={() =>
                    void sendSafeDeviceAction(device, `Preset ${label}`, () =>
                      client!.runInteractionPreset(device.device_id, presetId, controlCtx!),
                    )
                  }
                >
                  <Text style={styles.btnText}>{label}</Text>
                </Pressable>
              ))}
            </View>

            {(() => {
              const speaker = speakerByDevice[device.device_id];
              const speakerSupported =
                speaker?.supported ?? device.capabilities.includes('speaker_volume_v1');
              const speakerSummary =
                !speakerSupported
                  ? 'Unsupported on firmware'
                  : speaker?.freshness === 'CURRENT' && speaker.level !== null
                    ? `Reported ${speaker.level}% (session RAM)`
                    : speaker
                      ? `Freshness: ${speaker.freshness}`
                      : 'Session RAM';
              return (
                <View style={{ marginTop: spacing.xs }}>
                  <Text style={styles.metaText}>Speaker Volume · {speakerSummary}</Text>
                  <View style={styles.actionRow}>
                    {(
                      [
                        [0, 'Mute 0%'],
                        [30, '30%'],
                        [60, '60%'],
                        [85, '85%'],
                        [100, '100%'],
                      ] as ReadonlyArray<[number, string]>
                    ).map(([lvl, label]) => {
                      const active = speaker?.freshness === 'CURRENT' && speaker.level === lvl;
                      const disabled =
                        !device.online ||
                        !controlCtx ||
                        !speakerSupported ||
                        !client ||
                        Boolean(actionBusy);
                      return (
                        <Pressable
                          key={`vol-${lvl}`}
                          style={[
                            styles.btn,
                            active && { borderColor: colors.accent },
                            disabled && styles.btnDisabled,
                          ]}
                          disabled={disabled}
                          onPress={() =>
                            void sendSafeDeviceAction(device, `Volume ${lvl}%`, () =>
                              client!.setDeviceSpeakerVolume(device.device_id, lvl, controlCtx),
                            )
                          }
                        >
                          <Text style={styles.btnText}>{label}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              );
            })()}
          </View>
        );
      })}

      {/* Device Credential Lifecycle */}
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Device Credentials (Per-Device)</Text>
        {credsLoading ? <ActivityIndicator size="small" color={colors.accent} /> : null}
      </View>

      {credsError ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{credsError}</Text>
        </View>
      ) : null}

      {issuedCred ? (
        <View style={styles.secretCard}>
          <Text style={styles.secretTitle}>
            One-Time Rotated Token — {issuedCred.credential.device_id} (v{issuedCred.credential.version})
          </Text>
          <Text style={styles.secretWarning}>
            Held in volatile RAM only. Shown once; dismiss after delivering via controlled provisioning.
          </Text>
          <Text selectable style={styles.secretCode}>
            {issuedCred.token}
          </Text>
          <View style={styles.actionRow}>
            <Pressable
              style={styles.btnPrimary}
              onPress={async () => {
                await Clipboard.setStringAsync(issuedCred.token);
                setCredCopied(true);
              }}
            >
              <Text style={styles.btnPrimaryText}>{credCopied ? 'Copied' : 'Copy Token'}</Text>
            </Pressable>
            <Pressable
              style={styles.btn}
              onPress={() => {
                setIssuedCred(null);
                setCredCopied(false);
              }}
            >
              <Text style={styles.btnText}>Clear from Screen</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {confirmCredAction ? (
        <View style={styles.confirmCard}>
          <Text style={styles.confirmTitle}>
            Confirm {confirmCredAction.action.toUpperCase()} for {confirmCredAction.deviceId}?
          </Text>
          <Text style={styles.mutedText}>
            {confirmCredAction.action === 'rotate'
              ? 'Rotating invalidates the previous token and disconnects the current device session.'
              : 'Revoking immediately disconnects the device until re-paired or re-registered.'}
          </Text>
          <View style={styles.actionRow}>
            <Pressable
              style={styles.stopSmallBtn}
              onPress={() => void executeCredentialAction()}
            >
              <Text style={styles.stopSmallBtnText}>Confirm {confirmCredAction.action}</Text>
            </Pressable>
            <Pressable style={styles.btn} onPress={() => setConfirmCredAction(null)}>
              <Text style={styles.btnText}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {credentials.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.mutedText}>
            No per-device credential metadata loaded (requires Console token & scoped credential mode).
          </Text>
        </View>
      ) : (
        credentials.map((cred) => (
          <View key={cred.device_id} style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.deviceId}>{cred.device_id}</Text>
              <StatusBadge
                label={`${cred.status.toUpperCase()} v${cred.version}`}
                tone={cred.status === 'active' ? 'success' : 'neutral'}
              />
            </View>
            <Text style={styles.metaText}>Fingerprint: {cred.fingerprint}</Text>
            <View style={styles.actionRow}>
              <Pressable
                style={[styles.btn, Boolean(issuedCred) && styles.btnDisabled]}
                disabled={Boolean(issuedCred) || Boolean(actionBusy)}
                onPress={() =>
                  setConfirmCredAction({ action: 'rotate', deviceId: cred.device_id })
                }
              >
                <Text style={styles.btnText}>Rotate</Text>
              </Pressable>
              {cred.status === 'active' ? (
                <Pressable
                  style={[styles.btnDangerOutline, Boolean(issuedCred) && styles.btnDisabled]}
                  disabled={Boolean(issuedCred) || Boolean(actionBusy)}
                  onPress={() =>
                    setConfirmCredAction({ action: 'revoke', deviceId: cred.device_id })
                  }
                >
                  <Text style={styles.btnDangerOutlineText}>Revoke</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ))
      )}

      {/* Governance: OTA Readiness, PKI Certificates, AEC Telemetry & Unified Timeline */}
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>OTA, PKI, AEC &amp; Event Timeline</Text>
        <Pressable
          style={styles.refreshBtn}
          onPress={() => setGovOpen((prev) => !prev)}
        >
          <Text style={styles.refreshBtnText}>{govOpen ? 'Hide' : 'Inspect'}</Text>
        </Pressable>
      </View>

      {govOpen ? (
        <View style={styles.card}>
          {govLoading ? <ActivityIndicator size="small" color={colors.accent} /> : null}
          {onboardingSnap ? (
            <View style={{ gap: 4 }}>
              <Text style={styles.deviceId}>
                Onboarding &amp; Board Inventory ({onboardingSnap.device_id}) ·{' '}
                {onboardingSnap.software_state}
              </Text>
              <Text style={styles.metaText}>
                Steps:{' '}
                {onboardingSnap.steps.map((s) => `${s.id}=${s.state}`).join(' · ')}
              </Text>
              {onboardingSnap.discovery.inventory ? (
                <Text style={styles.metaText}>
                  Board: {onboardingSnap.discovery.inventory.board_profile} (
                  {onboardingSnap.discovery.inventory.chip_target}) · Addressable Flash{' '}
                  {onboardingSnap.discovery.inventory.flash_addressable_bytes !== null
                    ? `${Math.round(onboardingSnap.discovery.inventory.flash_addressable_bytes / (1024 * 1024))} MiB`
                    : 'N/A'}{' '}
                  · Physical Flash{' '}
                  {onboardingSnap.discovery.inventory.flash_detected_bytes !== null
                    ? `${Math.round(onboardingSnap.discovery.inventory.flash_detected_bytes / (1024 * 1024))} MiB`
                    : 'N/A'}{' '}
                  · PSRAM{' '}
                  {Math.round(
                    onboardingSnap.discovery.inventory.psram_heap_total_bytes / (1024 * 1024),
                  )}{' '}
                  MiB
                </Text>
              ) : null}
              <Text style={styles.mutedText}>
                Source: {onboardingSnap.source} · {onboardingSnap.hardware_acceptance} (discovery
                never grants control authority).
              </Text>
            </View>
          ) : null}
          {voiceHealth ? (
            <View style={styles.warnBox}>
              <Text style={styles.deviceId}>
                AEC Software Telemetry &amp; Speech Delivery ({voiceHealth.device_id})
              </Text>
              {timedAec?.current.freshness === 'REPORTED' && timedAec.current.observation ? (
                <Text style={styles.metaText}>
                  Sample: {timedAec.current.observation.mode} (rev{' '}
                  {timedAec.current.observation.domain_revision}) · filtered=
                  {timedAec.current.observation.filtered_blocks} · bypassed=
                  {timedAec.current.observation.bypassed_blocks} · span=
                  {timedAec.current.observation.aligned_samples}/
                  {timedAec.current.observation.max_span_samples} · age=
                  {timedAec.current.report_age_ms ?? '?'}ms
                </Text>
              ) : (
                <Text style={styles.metaText}>
                  AEC Sample Freshness: {timedAec?.current.freshness ?? 'UNKNOWN'} (stale or
                  unreported; counters withheld)
                </Text>
              )}
              <Text style={styles.mutedText}>
                Scope: SOFTWARE_SAMPLE · Duplex: {voiceHealth.voice.duplex_mode ?? 'HALF_DUPLEX'} ·
                hardware_acoustic_verified=false (not full-duplex room acceptance).
              </Text>
              {voiceHealth.active_turn?.active ? (
                <Text style={styles.metaText}>
                  [LIVE TURN] {voiceHealth.active_turn.turn_id}: stage=
                  {voiceHealth.active_turn.stage ?? 'running'}
                  {voiceHealth.active_turn.task_id
                    ? ` · task=${voiceHealth.active_turn.task_id}`
                    : ''}
                  {voiceHealth.active_turn.sentence_streaming
                    ? ` · sentenceStream first=${voiceHealth.active_turn.first_speakable_segment_ms ?? '?'}ms`
                    : ''}
                </Text>
              ) : null}
              {(voiceHealth.conversation?.turns ?? []).slice(0, 3).map((turn) => {
                const delivery = classifySpeechDelivery(turn);
                return (
                  <Text key={turn.turn_id} style={styles.metaText}>
                    [{delivery}] {turn.turn_id}: segments{' '}
                    {turn.tts_segments_played ?? 0}/{turn.tts_segments_dispatched ?? 0} · tools=
                    {turn.tool_calls === null ? 'UNKNOWN (interrupted)' : turn.tool_calls}
                    {turn.task_id ? ` · task=${turn.task_id}` : ''}
                    {(turn.approval_ids?.length ?? 0) > 0
                      ? ` · approvals=${turn.pending_approval_count ?? 0}/${turn.approval_ids?.length}`
                      : ''}
                  </Text>
                );
              })}
            </View>
          ) : null}
          {otaReadiness ? (
            <Text style={styles.metaText}>
              OTA ({otaReadiness.channel}): {otaReadiness.verdict} · source=
              {otaReadiness.device_source} · blockers=
              {otaReadiness.blockers.join(',') || 'none'} · autoFlash=false
            </Text>
          ) : otaReadinessError ? (
            <Text style={styles.warnText}>{otaReadinessError}</Text>
          ) : (
            <Text style={styles.mutedText}>OTA readiness unconfigured or no target selected.</Text>
          )}

          <Text style={styles.metaText}>
            PKI Certificates: {pkiCerts.length} loaded
            {pkiCerts[0]
              ? ` (latest ${pkiCerts[0].status.toUpperCase()} serial=${pkiCerts[0].serial_hex.slice(0, 12)})`
              : ''}
          </Text>
          <Text style={styles.mutedText}>
            Actuator Calibration & Open-Loop Boundary: Track neutral offset (±50 us) and
            attenuation-only straight-line trim (500..1000‰) are CRC-32 persisted locally via USB
            serial (&apos;track status|offset|trim|save|reset&apos; with raised tracks &amp; V+ cuttable);
            never exposed over remote network commands.
          </Text>

          <View style={styles.rowBetween}>
            <Text style={styles.deviceId}>
              Sentinel Rule Notices ({sentinelNotices.length} · Synced Read: {syncedReceiptKeys.size})
            </Text>
            {sentinelNotices.length > 0 ? (
              <Pressable style={styles.refreshBtn} onPress={() => void handleSyncNoticeReceipts()}>
                <Text style={styles.refreshBtnText}>Sync Read</Text>
              </Pressable>
            ) : null}
          </View>
          {sentinelNotices.slice(0, 5).map((ev) => {
            const rKey = makeRuleKey(ev);
            return (
              <Text key={rKey} style={styles.metaText}>
                [{syncedReceiptKeys.has(rKey) ? 'READ' : 'UNREAD'}] {ev.device_id} · {ev.rule_id}:{' '}
                {ev.summary}
              </Text>
            );
          })}

          <Text style={styles.deviceId}>
            Unified Timeline (Unread: {timelineUnread} · Ack never clears faults)
          </Text>
          {timelineItems.length === 0 ? (
            <Text style={styles.mutedText}>No cross-source timeline records.</Text>
          ) : (
            timelineItems.map((item) => (
              <View key={item.notification_id} style={styles.rowBetween}>
                <View style={styles.titleArea}>
                  <Text style={styles.kvText}>
                    [{item.source}] {item.title} ({item.status})
                  </Text>
                  <Text style={styles.metaText}>{item.summary}</Text>
                </View>
                {!item.acknowledged ? (
                  <Pressable
                    style={styles.refreshBtn}
                    onPress={() => void handleAckTimeline(item.notification_id)}
                  >
                    <Text style={styles.refreshBtnText}>Ack</Text>
                  </Pressable>
                ) : (
                  <StatusBadge label="ACKED" tone="neutral" />
                )}
              </View>
            ))
          )}
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, gap: spacing.md, paddingBottom: 32 },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: colors.textPrimary },
  refreshBtn: {
    minHeight: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    backgroundColor: colors.accentSoft,
    justifyContent: 'center',
  },
  refreshBtnText: { fontSize: 12, fontWeight: '700', color: colors.accentDark },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: spacing.md,
    gap: spacing.sm,
  },
  cardSelected: { borderColor: colors.accent, borderWidth: 2 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
  titleArea: { flex: 1 },
  deviceId: { fontSize: 15, fontWeight: '800', color: colors.textPrimary },
  metaText: { fontSize: 12, color: colors.textMuted },
  mutedText: { fontSize: 12, color: colors.textSecondary },
  badgeRow: { flexDirection: 'row', gap: 6 },
  kvGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  kvText: { fontSize: 12, color: colors.textSecondary, minWidth: '45%' },
  capRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  actionRow: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap', marginTop: 4 },
  btn: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceAlt,
    justifyContent: 'center',
    alignItems: 'center',
  },
  btnDisabled: { opacity: 0.45 },
  btnText: { fontSize: 13, fontWeight: '700', color: colors.textPrimary },
  btnPrimary: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    backgroundColor: colors.accent,
    justifyContent: 'center',
    alignItems: 'center',
  },
  btnPrimaryText: { fontSize: 13, fontWeight: '700', color: '#ffffff' },
  btnDangerOutline: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.danger,
    justifyContent: 'center',
    alignItems: 'center',
  },
  btnDangerOutlineText: { fontSize: 13, fontWeight: '700', color: colors.danger },
  stopSmallBtn: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    backgroundColor: colors.danger,
    justifyContent: 'center',
    alignItems: 'center',
  },
  stopSmallBtnText: { fontSize: 13, fontWeight: '800', color: '#ffffff' },
  errorBox: { backgroundColor: colors.dangerSoft, padding: spacing.md, borderRadius: radii.sm },
  errorText: { color: colors.dangerDark, fontSize: 12, fontWeight: '600' },
  noticeBox: { backgroundColor: colors.accentSoft, padding: spacing.md, borderRadius: radii.sm },
  noticeText: { color: colors.accentDark, fontSize: 12, fontWeight: '600' },
  warnBox: { backgroundColor: colors.warningSoft, padding: spacing.sm, borderRadius: radii.sm },
  warnText: { color: colors.warning, fontSize: 12, fontWeight: '700' },
  secretCard: {
    backgroundColor: '#fffbeb',
    borderWidth: 1,
    borderColor: '#f59e0b',
    borderRadius: radii.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  secretTitle: { fontSize: 14, fontWeight: '800', color: colors.warning },
  secretWarning: { fontSize: 12, color: colors.textSecondary },
  secretCode: {
    fontFamily: 'monospace',
    fontSize: 13,
    padding: spacing.sm,
    backgroundColor: '#ffffff',
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.textPrimary,
  },
  confirmCard: {
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: colors.danger,
    borderRadius: radii.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  confirmTitle: { fontSize: 14, fontWeight: '800', color: colors.dangerDark },
});
