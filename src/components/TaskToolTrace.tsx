import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { operatorErrorMessage } from '@coco/api-client';
import type { TaskInteraction, TaskTrace, TraceStepStatus } from '@coco/protocol';
import { useCoCo } from '../context/CoCoContext';
import { colors, MIN_TOUCH_TARGET, radii, spacing } from '../theme/tokens';

const labels: Record<TraceStepStatus, string> = {
  started: 'Started; final outcome not observed', executed: 'Tool returned', sent: 'Sent; execution unconfirmed',
  pending_approval: 'Approval requested', blocked: 'Blocked', failed: 'Failed',
  cancelled_before_execution: 'Cancelled before execution', uncertain: 'Uncertain; inspect effects',
};
const reasonLabels: Record<string, string> = {
  LIMIT_REACHED: 'Additional retained events may exist', TERMINAL_OBSERVATION_MISSING: 'Some final outcomes are not retained',
  START_OBSERVATION_MISSING: 'Some start observations are not retained', NO_RETAINED_LINKED_EVIDENCE: 'No linked records in this retained window',
  STORE_UNAVAILABLE: 'Record storage unavailable',
};
const time = (value: number | null) => value === null ? 'Not observed' : new Date(value * 1000).toLocaleString();

export function TaskToolTrace({ taskId }: { taskId: string }) {
  const { client, mode, authRevision } = useCoCo();
  const scope = useRef({ client, mode, authRevision, version: 0 });
  if (scope.current.client !== client || scope.current.mode !== mode || scope.current.authRevision !== authRevision) {
    scope.current = { client, mode, authRevision, version: scope.current.version + 1 };
  }
  return <TraceForScope key={`${taskId}:${scope.current.version}`} taskId={taskId} />;
}

function TraceForScope({ taskId }: { taskId: string }) {
  const { client, mode, authStore, isForeground } = useCoCo();
  const [expanded, setExpanded] = useState(false), [reload, setReload] = useState(0);
  const [interaction, setInteraction] = useState<TaskInteraction | null>(null);
  const [interactionError, setInteractionError] = useState('');
  const [withdrawing, setWithdrawing] = useState(false);
  const [trace, setTrace] = useState<TaskTrace | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(false);
  const revision = useRef(authStore.getRevision()).current;
  const consoleReady = Boolean(client && (mode === 'mock' || authStore.hasToken('console')));
  const auditReady = Boolean(client && (mode === 'mock' || authStore.hasToken('audit')));

  useEffect(() => {
    if (!client || !expanded || (!consoleReady && !auditReady) || !isForeground) return;
    let departed = false, timeout: ReturnType<typeof setTimeout> | undefined;
    let abort!: () => void;
    const controller = new AbortController();
    const current = () => !departed && revision === authStore.getRevision() && !controller.signal.aborted;
    setLoading(true);
    setError('');
    setInteractionError('');
    const interrupted = new Promise<never>((_, reject) => {
      abort = () => reject(new Error('Tool record read cancelled'));
      controller.signal.addEventListener('abort', abort, { once: true });
      timeout = setTimeout(() => { controller.abort(); reject(new Error('Tool record read timed out')); }, 10000);
    });

    const loadAll = async () => {
      await Promise.all([
        consoleReady
          ? client
              .taskInteraction(taskId, controller.signal)
              .then((val) => {
                if (current()) setInteraction(val);
              })
              .catch((err) => {
                if (current()) {
                  setInteractionError(
                    operatorErrorMessage(err, 'Durable task/approval interaction unavailable.'),
                  );
                }
              })
          : Promise.resolve(),
        auditReady
          ? client
              .taskTrace(taskId, controller.signal)
              .then((val) => {
                if (current()) setTrace(val);
              })
              .catch((err) => {
                if (current()) {
                  setError(operatorErrorMessage(err, 'Tool records unavailable. Refresh to retry.'));
                }
              })
          : Promise.resolve(),
      ]);
    };

    void Promise.race([loadAll(), interrupted])
      .catch((err) => {
        if (!departed && revision === authStore.getRevision()) {
          setError(operatorErrorMessage(err, 'Task record read interrupted.'));
        }
      })
      .finally(() => {
        clearTimeout(timeout);
        controller.signal.removeEventListener('abort', abort);
        if (!departed && revision === authStore.getRevision()) setLoading(false);
      });
    return () => { departed = true; clearTimeout(timeout); controller.abort(); };
  }, [client, taskId, expanded, consoleReady, auditReady, isForeground, reload, revision, authStore]);

  const handleWithdrawPending = async () => {
    if (!client || withdrawing || revision !== authStore.getRevision()) return;
    setWithdrawing(true);
    setInteractionError('');
    try {
      const next = await client.withdrawTaskApprovals(taskId);
      if (revision === authStore.getRevision()) {
        setInteraction(next);
      }
    } catch (err) {
      if (revision === authStore.getRevision()) {
        setInteractionError(
          operatorErrorMessage(err, 'Withdrawal result unconfirmed; refresh before retrying.'),
        );
      }
    } finally {
      if (revision === authStore.getRevision()) setWithdrawing(false);
    }
  };

  return <View style={styles.root}>
    <Pressable style={styles.button} accessibilityRole="button" accessibilityState={{ expanded }}
      onPress={() => { if (revision === authStore.getRevision()) setExpanded(value => !value); }}>
      <Text style={styles.buttonText}>{expanded ? 'Close task & tool records' : 'Inspect task & approvals'}</Text>
    </Pressable>
    {expanded ? <View style={styles.body}>
      <View style={styles.heading}>
        <Text style={styles.title}>Durable task &amp; approval state</Text>
        <Pressable style={styles.button} accessibilityRole="button" disabled={loading || withdrawing || !isForeground} onPress={() => setReload(value => value + 1)}>
          <Text style={styles.buttonText}>Refresh records</Text>
        </Pressable>
        {loading || withdrawing ? <ActivityIndicator color={colors.accent} size="small" /> : null}
      </View>
      <Text style={styles.caption}>Request completion, approval decision, tool return and physical device effects are separate facts (automatic_resume=false).</Text>

      {consoleReady ? (
        interaction ? (
          <View style={styles.step}>
            <Text style={styles.title}>
              Interaction: {interaction.interaction_state} (request: {interaction.request_status})
            </Text>
            <Text style={styles.caption}>
              Task {interaction.task_storage} · Approvals {interaction.approval_storage} · Correlation {interaction.correlation}
            </Text>
            {interaction.approvals.map((ap) => (
              <Text key={ap.approval_id} selectable style={styles.caption}>
                • [{ap.execution}] {ap.tool} (step {ap.step_index}) · decision={ap.decision} · {ap.approval_id}
                {ap.result_summary ? ` — ${ap.result_summary}` : ''}
              </Text>
            ))}
            {interaction.approvals.some((ap) => ap.withdrawable) ? (
              <Pressable
                style={styles.button}
                disabled={withdrawing}
                onPress={() => void handleWithdrawPending()}
              >
                <Text style={styles.buttonText}>Withdraw pending Console approvals</Text>
              </Pressable>
            ) : null}
          </View>
        ) : interactionError ? (
          <Text style={styles.error}>{interactionError}</Text>
        ) : null
      ) : null}

      {!auditReady ? (
        <Text style={styles.caption}>Add Audit access in Settings to read step-level audit records. Console ownership shows durable task/approval state above.</Text>
      ) : (
        <>
          {error ? <Text style={styles.error}>{error}{trace ? ' Showing the last successful retained snapshot.' : ''}</Text> : null}
          {trace ? <>
            <Text style={styles.caption}>{trace.storage === 'PERSISTENT' ? 'Persisted audit records' : 'Process-local audit records'} · {trace.coverage} · {time(trace.generated_at)}</Text>
            {trace.coverage_reasons.length ? <Text style={styles.caption}>{trace.coverage_reasons.map(reason => reasonLabels[reason] ?? reason).join('; ')}</Text> : null}
            {!trace.steps.length ? <Text style={styles.caption}>No retained linked steps are available. This does not prove no tools ran.</Text> : null}
            <ScrollView style={styles.steps} nestedScrollEnabled>
              {trace.steps.map(step => <View style={styles.step} key={step.step_id}>
                <Text selectable style={styles.title}>{step.step_index}. {step.tool}</Text>
                <Text style={styles.status}>{labels[step.status]}</Text>
                <Text style={styles.caption}>Round {step.round_index} · {step.category} · {step.origin.origin}</Text>
                <Text style={styles.caption}>Start: {time(step.started_at)} · Return: {time(step.finished_at)}</Text>
                {step.origin.bound_device_id ? <Text selectable style={styles.caption}>Device {step.origin.bound_device_id} · generation {step.origin.bound_generation}</Text> : null}
                {step.reason_code ? <Text style={styles.caption}>{step.reason_code}</Text> : null}
                {step.approval_id ? <Text selectable style={styles.caption}>Approval {step.approval_id} · {step.approval?.status ?? 'No retained decision'}</Text> : null}
                {step.approval ? <Text style={styles.caption}>Latest decision: {step.approval.decision ?? 'Not observed'} · {time(step.approval.decided_at)}</Text> : null}
              </View>)}
            </ScrollView>
            {trace.steps.some(step => step.approval_id !== null) ? <Text style={styles.caption}>Use the Approvals tab for any authorized decision. Reading these records does not approve or replay work.</Text> : null}
          </> : null}
        </>
      )}
    </View> : null}
  </View>;
}

const styles = StyleSheet.create({
  root: { borderTopWidth: 1, borderTopColor: colors.borderLight, paddingTop: spacing.sm },
  button: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center', paddingHorizontal: spacing.xs, alignSelf: 'flex-start' },
  buttonText: { color: colors.accentDark, fontSize: 12, fontWeight: '700' },
  body: { gap: spacing.sm },
  heading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  title: { color: colors.textPrimary, fontSize: 13, fontWeight: '700' },
  status: { color: colors.textSecondary, fontSize: 12, fontWeight: '600' },
  caption: { color: colors.textMuted, fontSize: 11 },
  error: { color: colors.dangerDark, fontSize: 12 },
  steps: { maxHeight: 300 },
  step: { padding: spacing.sm, marginBottom: spacing.sm, gap: spacing.xs, backgroundColor: colors.surfaceAlt, borderRadius: radii.sm },
});
