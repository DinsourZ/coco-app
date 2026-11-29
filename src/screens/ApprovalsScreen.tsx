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
import type {
  Approval,
  AuditStreamRecord,
  OperationsReadinessReport,
  OwnedApproval,
  SecurityGovernanceLog,
  SecurityPostureSummary,
  StoreCoverageSummary,
} from '@coco/protocol';
import { StatusBadge } from '../components/StatusBadge';
import { useCoCo } from '../context/CoCoContext';
import { colors, MIN_TOUCH_TARGET, radii, spacing } from '../theme/tokens';

export function ApprovalsScreen() {
  const { mode, client, authStore, authRevision } = useCoCo();

  const [owned, setOwned] = useState<OwnedApproval[]>([]);
  const [approverQueue, setApproverQueue] = useState<Approval[]>([]);
  const [posture, setPosture] = useState<SecurityPostureSummary | null>(null);
  const [coverage, setCoverage] = useState<StoreCoverageSummary | null>(null);
  const [readiness, setReadiness] = useState<OperationsReadinessReport | null>(null);
  const [readinessCopied, setReadinessCopied] = useState(false);
  const [govLog, setGovLog] = useState<SecurityGovernanceLog | null>(null);
  const [toolAuditCount, setToolAuditCount] = useState<number | null>(null);

  const [loading, setLoading] = useState(false);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canReadConsole = mode === 'mock' || authStore.hasToken('console');
  const canReadApprover = mode === 'mock' || authStore.hasToken('approver');
  const canReadAudit = mode === 'mock' || authStore.hasToken('audit');

  const refreshAll = useCallback(async () => {
    setReadinessCopied(false);
    if (!client) {
      setOwned([]);
      setApproverQueue([]);
      setPosture(null);
      setCoverage(null);
      setReadiness(null);
      setGovLog(null);
      setToolAuditCount(null);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const [ownedRes, postureRes, covRes, readyRes, queueRes, govRes, toolsRes] = await Promise.all([
        canReadConsole ? client.ownedApprovals() : Promise.resolve(null),
        canReadConsole ? client.securityPosture().catch(() => null) : Promise.resolve(null),
        canReadConsole ? client.operationsBackupCoverage().catch(() => null) : Promise.resolve(null),
        canReadConsole ? client.operationsReadinessReport().catch(() => null) : Promise.resolve(null),
        canReadApprover ? client.approvals() : Promise.resolve(null),
        canReadAudit ? client.securityGovernanceLog(25) : Promise.resolve(null),
        canReadAudit ? client.toolAudit().catch((): AuditStreamRecord[] => []) : Promise.resolve(null),
      ]);

      setOwned(ownedRes ? ownedRes.approvals : []);
      setPosture(postureRes);
      setCoverage(covRes);
      setReadiness(readyRes);
      setApproverQueue(queueRes ?? []);
      setGovLog(govRes);
      setToolAuditCount(toolsRes ? toolsRes.length : null);
    } catch (err) {
      setError(operatorErrorMessage(err, 'Failed to load approvals or security audit state.'));
    } finally {
      setLoading(false);
    }
  }, [client, canReadConsole, canReadApprover, canReadAudit]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll, authRevision]);

  const handleWithdraw = async (approvalId: string) => {
    if (!client) return;
    setBusyActionId(approvalId);
    setError(null);
    try {
      const res = await client.withdrawApproval(approvalId);
      setNotice(`Withdrew owned request ${res.approval_id} (${res.status}).`);
      await refreshAll();
    } catch (err) {
      setError(operatorErrorMessage(err, 'Could not withdraw pending approval.'));
    } finally {
      setBusyActionId(null);
    }
  };

  const handleDecision = async (approvalId: string, decision: 'approve' | 'reject') => {
    if (!client) return;
    setBusyActionId(approvalId);
    setError(null);
    try {
      const updated =
        decision === 'approve'
          ? await client.approve(approvalId)
          : await client.reject(approvalId);
      setNotice(`Decision recorded for ${updated.approval_id}: ${updated.status.toUpperCase()}.`);
      await refreshAll();
    } catch (err) {
      setError(operatorErrorMessage(err, `Could not ${decision} request.`));
    } finally {
      setBusyActionId(null);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Header & Refresh */}
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <View style={styles.flexOne}>
            <Text style={styles.sectionTitle}>Approvals &amp; Security Governance</Text>
            <Text style={styles.mutedText}>
              Strict separation of duties: Console withdraws own requests, Approver decides pending
              actions, and Audit reads the SHA-256 governance hash chain.
            </Text>
          </View>
          <Pressable style={styles.btn} disabled={loading} onPress={() => void refreshAll()}>
            <Text style={styles.btnText}>{loading ? 'Loading...' : 'Refresh'}</Text>
          </Pressable>
        </View>
        {loading ? <ActivityIndicator size="small" color={colors.accent} /> : null}
      </View>

      {notice ? (
        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>{notice}</Text>
        </View>
      ) : null}
      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      {/* 1. Requester Owned Approvals (Console Role) */}
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>My Requested Approvals (Console)</Text>
          <StatusBadge
            label={canReadConsole ? `${owned.length} ITEMS` : 'CONSOLE TOKEN UNSET'}
            tone={canReadConsole ? 'accent' : 'warning'}
          />
        </View>
        {!canReadConsole ? (
          <Text style={styles.mutedText}>
            Configure a Console RAM token in Settings to inspect or withdraw your pending requests.
          </Text>
        ) : owned.length === 0 ? (
          <Text style={styles.mutedText}>No requester-owned approvals recorded.</Text>
        ) : (
          owned.map((item) => (
            <View key={item.approval_id} style={styles.itemRow}>
              <View style={styles.rowBetween}>
                <Text style={styles.label}>{item.tool}</Text>
                <StatusBadge
                  label={item.status.toUpperCase()}
                  tone={item.status === 'pending' ? 'warning' : 'neutral'}
                />
              </View>
              <Text style={styles.mutedText}>ID: {item.approval_id}</Text>
              <Text style={styles.mutedText}>Reason: {item.reason_summary}</Text>
              <Text style={styles.codeText}>{item.arguments_summary}</Text>
              {item.withdrawable ? (
                <Pressable
                  style={styles.btnDangerOutline}
                  disabled={busyActionId === item.approval_id}
                  onPress={() => void handleWithdraw(item.approval_id)}
                >
                  <Text style={styles.btnDangerOutlineText}>
                    {busyActionId === item.approval_id ? 'Withdrawing...' : 'Withdraw Request'}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ))
        )}
      </View>

      {/* 2. Approver Review Queue (Approver Role) */}
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>Approver Review Queue (Approver)</Text>
          <StatusBadge
            label={canReadApprover ? 'APPROVER READY' : 'SEPARATE ROLE REQUIRED'}
            tone={canReadApprover ? 'success' : 'neutral'}
          />
        </View>
        {!canReadApprover ? (
          <Text style={styles.mutedText}>
            Separation-of-duties protection: set a distinct Approver Bearer Token in Settings to
            approve or reject sensitive tool/motion actions.
          </Text>
        ) : approverQueue.length === 0 ? (
          <Text style={styles.mutedText}>Approver queue is empty.</Text>
        ) : (
          approverQueue.map((item) => (
            <View key={item.approval_id} style={styles.itemRow}>
              <View style={styles.rowBetween}>
                <Text style={styles.label}>{item.tool}</Text>
                <StatusBadge
                  label={item.status.toUpperCase()}
                  tone={
                    item.status === 'pending'
                      ? 'warning'
                      : item.status === 'approved' || item.status === 'executed'
                        ? 'success'
                        : 'neutral'
                  }
                />
              </View>
              <Text style={styles.mutedText}>{item.reason}</Text>
              <Text style={styles.codeText}>{JSON.stringify(item.args_redacted)}</Text>
              {item.status === 'pending' ? (
                <View style={styles.row}>
                  <Pressable
                    style={styles.btnPrimary}
                    disabled={busyActionId === item.approval_id}
                    onPress={() => void handleDecision(item.approval_id, 'approve')}
                  >
                    <Text style={styles.btnPrimaryText}>Approve</Text>
                  </Pressable>
                  <Pressable
                    style={styles.btnDangerOutline}
                    disabled={busyActionId === item.approval_id}
                    onPress={() => void handleDecision(item.approval_id, 'reject')}
                  >
                    <Text style={styles.btnDangerOutlineText}>Reject</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          ))
        )}
      </View>

      {/* 3. Deployment Security Posture & Hash-Chained Governance Audit */}
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>Security Posture &amp; Audit Chain</Text>
          {posture ? (
            <StatusBadge
              label={`POSTURE: ${posture.overall_posture}`}
              tone={
                posture.overall_posture === 'HARDENED'
                  ? 'success'
                  : posture.overall_posture === 'DEGRADED'
                    ? 'danger'
                    : 'accent'
              }
            />
          ) : null}
        </View>

        {posture ? (
          <View style={styles.postureBox}>
            <Text style={styles.mutedText}>
              Auth: {posture.operator_auth.mode} · Device Creds:{' '}
              {posture.device_trust.credential_mode} · mTLS:{' '}
              {posture.device_trust.mtls_required ? 'REQUIRED' : 'OPTIONAL'}
            </Text>
            <Text style={styles.mutedText}>
              PKI CA: {posture.device_trust.pki_ready ? 'READY' : 'UNCONFIGURED'} · OTA Auto-Flash:{' '}
              {String(posture.ota_governance.auto_flash_enabled)} · Rate Limit:{' '}
              {posture.runtime_protections.governance_mutation_rate_limit_per_min}/min
            </Text>
            {posture.warnings.length > 0 ? (
              <Text style={styles.warningText}>Warnings: {posture.warnings.join(', ')}</Text>
            ) : null}
          </View>
        ) : (
          <Text style={styles.mutedText}>
            Security posture summary requires Console access on a Wave-3 CoCo OS backend.
          </Text>
        )}

        {coverage ? (
          <View style={styles.postureBox}>
            <Text style={styles.label}>
              Private Store Recovery Coverage: {coverage.verdict} ({coverage.covered_count}/
              {coverage.configured_count} stores)
            </Text>
            {coverage.last_snapshot ? (
              <Text style={styles.mutedText}>Latest Snapshot: {coverage.last_snapshot}</Text>
            ) : null}
            {coverage.uncovered_stores.length > 0 ? (
              <Text style={styles.warningText}>
                Unmapped Stores: {coverage.uncovered_stores.join(', ')}
              </Text>
            ) : null}
          </View>
        ) : null}

        {readiness ? (
          <View style={styles.postureBox}>
            <View style={styles.rowBetween}>
              <Text style={styles.label}>
                Cross-Subsystem Readiness: {readiness.overall_readiness}
              </Text>
              <Pressable
                style={styles.btn}
                onPress={async () => {
                  await Clipboard.setStringAsync(JSON.stringify(readiness, null, 2));
                  setReadinessCopied(true);
                }}
              >
                <Text style={styles.btnText}>
                  {readinessCopied ? 'Copied JSON' : 'Copy Redacted JSON'}
                </Text>
              </Pressable>
            </View>
            <Text style={styles.mutedText}>
              Workflows: {readiness.workflow_summary.available}/
              {readiness.workflow_summary.max_active} slots · Fleet Online:{' '}
              {readiness.fleet_and_aec.online_devices}/{readiness.fleet_and_aec.registered_devices}{' '}
              (current {readiness.fleet_and_aec.status_current_online ?? 0}, AEC sample{' '}
              {readiness.fleet_and_aec.aec_reported_online}) · Push Subs:{' '}
              {readiness.mobile_push_summary?.active_subscriptions ?? 0} · HIL:{' '}
              {readiness.hil_summary.records} rec (
              {readiness.hil_summary.all_hardware_verified ? 'VERIFIED' : 'UNVERIFIED'})
            </Text>
          </View>
        ) : null}

        {!canReadAudit ? (
          <Text style={styles.mutedText}>
            Configure an independent Audit Bearer Token in Settings to read the redacted tool stream
            and SHA-256 governance hash chain.
          </Text>
        ) : govLog ? (
          <View style={styles.auditSection}>
            <View style={styles.row}>
              <StatusBadge
                label={govLog.chain_valid ? 'SHA-256 CHAIN VALID' : 'CHAIN BROKEN'}
                tone={govLog.chain_valid ? 'success' : 'danger'}
              />
              <StatusBadge label={`STORE: ${govLog.persistence.toUpperCase()}`} tone="neutral" />
              {toolAuditCount !== null ? (
                <StatusBadge label={`TOOL EVENTS: ${toolAuditCount}`} tone="neutral" />
              ) : null}
            </View>
            {govLog.events.length === 0 ? (
              <Text style={styles.mutedText}>No governance mutations recorded yet.</Text>
            ) : (
              [...govLog.events].reverse().slice(0, 10).map((ev) => (
                <View key={ev.seq} style={styles.itemRow}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.label}>
                      #{ev.seq} {ev.action}
                    </Text>
                    <Text style={styles.mutedText}>{ev.outcome}</Text>
                  </View>
                  <Text style={styles.mutedText}>
                    Target: {ev.target_id} · Role: {ev.actor_role}
                  </Text>
                  <Text style={styles.codeText}>
                    hash {ev.entry_hash.slice(0, 16)}... (prev {ev.prev_hash.slice(0, 12)}...)
                  </Text>
                </View>
              ))
            )}
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, gap: spacing.md, paddingBottom: 32 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: spacing.md,
    gap: spacing.sm,
  },
  sectionTitle: { fontSize: 15, fontWeight: '800', color: colors.textPrimary },
  label: { fontSize: 13, fontWeight: '700', color: colors.textPrimary },
  mutedText: { fontSize: 12, color: colors.textSecondary, lineHeight: 18 },
  warningText: { fontSize: 12, color: colors.warning, fontWeight: '600' },
  codeText: {
    fontSize: 11,
    color: colors.textSecondary,
    backgroundColor: colors.surfaceAlt,
    padding: spacing.xs,
    borderRadius: radii.sm,
  },
  flexOne: { flex: 1, paddingRight: spacing.sm },
  row: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap', alignItems: 'center' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  itemRow: {
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
    gap: 6,
  },
  postureBox: {
    backgroundColor: colors.surfaceAlt,
    padding: spacing.sm,
    borderRadius: radii.sm,
    gap: 4,
  },
  auditSection: { gap: spacing.sm, paddingTop: spacing.xs },
  btn: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceAlt,
    justifyContent: 'center',
    alignItems: 'center',
  },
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
  noticeBox: { backgroundColor: colors.accentSoft, padding: spacing.md, borderRadius: radii.sm },
  noticeText: { color: colors.accentDark, fontSize: 12, fontWeight: '600' },
  errorBox: { backgroundColor: colors.dangerSoft, padding: spacing.md, borderRadius: radii.sm },
  errorText: { color: colors.dangerDark, fontSize: 12, fontWeight: '600' },
});
