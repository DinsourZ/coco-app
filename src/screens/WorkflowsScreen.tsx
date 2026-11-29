import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { operatorErrorMessage } from '@coco/api-client';
import {
  generateChatRequestId,
  type AiProfileSummary,
  type WorkflowFinalResult,
  type WorkflowQueryItem,
  type WorkflowRuntimeStatus,
  type WorkflowSnapshot,
  type WorkflowTaskSummary,
} from '@coco/protocol';
import { StatusBadge } from '../components/StatusBadge';
import { useCoCo } from '../context/CoCoContext';
import { colors, MIN_TOUCH_TARGET, radii, spacing } from '../theme/tokens';

export function WorkflowsScreen() {
  const {
    client,
    mode,
    authStore,
    authRevision,
    selectedDeviceId,
    workflowSocketRevision,
  } = useCoCo();

  const [goal, setGoal] = useState('');
  const [stepsText, setStepsText] = useState('');
  const [maxModelCalls, setMaxModelCalls] = useState('8');
  const [profiles, setProfiles] = useState<AiProfileSummary[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null);

  const [recentTasks, setRecentTasks] = useState<WorkflowTaskSummary[]>([]);
  const [activeWorkflow, setActiveWorkflow] = useState<WorkflowSnapshot | null>(null);
  const [runtimeStatus, setRuntimeStatus] = useState<WorkflowRuntimeStatus | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<WorkflowQueryItem[] | null>(null);
  const [searchCursor, setSearchCursor] = useState<string | null>(null);
  const [skipUnconfirmed, setSkipUnconfirmed] = useState(false);

  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [finalResult, setFinalResult] = useState<WorkflowFinalResult | null>(null);
  const [finalResultLoading, setFinalResultLoading] = useState(false);
  const [finalResultError, setFinalResultError] = useState<string | null>(null);
  const [resultCopied, setResultCopied] = useState(false);
  const [resultReloadSeq, setResultReloadSeq] = useState(0);

  const activeTaskId = activeWorkflow?.task.task_id ?? null;
  const activeTaskStatus = activeWorkflow?.task.status ?? null;

  useEffect(() => {
    setResultCopied(false);
    if (!client || !activeTaskId || activeTaskStatus !== 'succeeded') {
      setFinalResult(null);
      setFinalResultError(null);
      setFinalResultLoading(false);
      return;
    }
    if (mode === 'live' && !authStore.hasToken('console')) {
      setFinalResult(null);
      setFinalResultError(null);
      setFinalResultLoading(false);
      return;
    }
    const controller = new AbortController();
    setFinalResultLoading(true);
    setFinalResultError(null);
    client
      .workflowResult(activeTaskId, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setFinalResult(res);
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setFinalResult(null);
          setFinalResultError(operatorErrorMessage(err, 'Complete workflow result unavailable.'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setFinalResultLoading(false);
        }
      });
    return () => controller.abort();
  }, [client, mode, authStore, authRevision, activeTaskId, activeTaskStatus, resultReloadSeq]);

  const loadWorkflows = useCallback(async () => {
    if (!client) return;
    if (mode === 'live' && !authStore.hasToken('console')) {
      setRecentTasks([]);
      setActiveWorkflow(null);
      return;
    }
    setLoading(true);
    try {
      const [recent, profileCat, rt] = await Promise.all([
        client.recentWorkflows(),
        client.aiProfiles().catch(() => null),
        client.workflowRuntime().catch(() => null),
      ]);
      setRecentTasks(recent.tasks);
      setRuntimeStatus(rt);
      if (profileCat) {
        setProfiles(profileCat.profiles);
      }
      if (activeWorkflow) {
        const refreshed = await client.getWorkflow(activeWorkflow.task.task_id).catch(() => null);
        if (refreshed) setActiveWorkflow(refreshed);
      } else if (recent.tasks.length > 0) {
        const first = await client.getWorkflow(recent.tasks[0].task_id).catch(() => null);
        if (first) setActiveWorkflow(first);
      }
      setError(null);
    } catch (err) {
      setError(operatorErrorMessage(err, 'Unable to load workflows.'));
    } finally {
      setLoading(false);
    }
  }, [client, mode, authStore, activeWorkflow]);

  useEffect(() => {
    void loadWorkflows();
  }, [authRevision, mode, workflowSocketRevision]);

  const inspectWorkflow = async (taskId: string) => {
    if (!client) return;
    setLoading(true);
    setSkipUnconfirmed(false);
    try {
      const detail = await client.getWorkflow(taskId);
      setActiveWorkflow(detail);
      setError(null);
    } catch (err) {
      setError(operatorErrorMessage(err, 'Could not inspect workflow checkpoint.'));
    } finally {
      setLoading(false);
    }
  };

  const handleSearch = async (appendCursor?: string | null) => {
    if (!client) return;
    setLoading(true);
    try {
      const page = await client.queryWorkflows({
        query: searchQuery.trim() || undefined,
        limit: 10,
        cursor: appendCursor ?? undefined,
      });
      setSearchResults((prev) =>
        appendCursor && prev ? [...prev, ...page.tasks] : page.tasks,
      );
      setSearchCursor(page.has_more ? page.next_cursor : null);
      setError(null);
    } catch (err) {
      setError(operatorErrorMessage(err, 'Workflow search unavailable.'));
    } finally {
      setLoading(false);
    }
  };

  const handleLaunch = async () => {
    if (!client || busy) return;
    const cleanGoal = goal.trim();
    const steps = stepsText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (!cleanGoal || steps.length === 0 || steps.length > 8) {
      setError('Provide a goal and between 1 and 8 explicit steps (one per line).');
      return;
    }
    const parsedBudget = Math.max(1, Math.min(32, Number.parseInt(maxModelCalls, 10) || 8));

    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const snap = await client.launchWorkflow({
        goal: cleanGoal,
        steps,
        request_id: generateChatRequestId(),
        max_model_calls: parsedBudget,
        model_profile_id: selectedProfileId,
        device_id: selectedDeviceId,
      });
      setActiveWorkflow(snap);
      setGoal('');
      setStepsText('');
      setNotice(
        `Launched workflow ${snap.task.task_id}. Saved checkpoints never replay automatically on restart.`,
      );
      const recent = await client.recentWorkflows();
      setRecentTasks(recent.tasks);
    } catch (err) {
      setError(operatorErrorMessage(err, 'Workflow launch failed.'));
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    if (!client || !activeWorkflow || busy) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await client.cancelWorkflow(activeWorkflow.task.task_id);
      setActiveWorkflow(updated);
      setNotice(
        updated.cancellation_requested
          ? 'Cancellation requested. Already-issued approvals or device STOP remain independent.'
          : 'Workflow is no longer running locally.',
      );
    } catch (err) {
      setError(operatorErrorMessage(err, 'Could not cancel workflow.'));
    } finally {
      setBusy(false);
    }
  };

  const handleContinue = async () => {
    if (!client || !activeWorkflow?.plan || busy) return;
    const remaining = activeWorkflow.plan.steps
      .filter((step) => step.status === 'todo')
      .map((step) => step.text);
    if (remaining.length === 0) {
      setError('No unstarted (todo) steps remain in this workflow.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const continued = await client.continueWorkflow(activeWorkflow.task.task_id, {
        goal: activeWorkflow.plan.goal,
        steps: remaining,
        request_id: generateChatRequestId(),
        expected_revision: activeWorkflow.revision,
        skip_unconfirmed_step: skipUnconfirmed,
        max_model_calls: activeWorkflow.model_calls?.limit ?? 8,
        model_profile_id: selectedProfileId ?? activeWorkflow.requested_profile_id,
        device_id: selectedDeviceId,
      });
      setActiveWorkflow(continued);
      setSkipUnconfirmed(false);
      setNotice(`Continued remaining steps in new workflow ${continued.task.task_id}.`);
      const recent = await client.recentWorkflows();
      setRecentTasks(recent.tasks);
    } catch (err) {
      setError(operatorErrorMessage(err, 'Workflow continuation rejected.'));
    } finally {
      setBusy(false);
    }
  };

  const hasDoingStep = Boolean(
    activeWorkflow?.plan?.steps.some((step) => step.status === 'doing'),
  );
  const remainingCount =
    activeWorkflow?.plan?.steps.filter((step) => step.status === 'todo').length ?? 0;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Bounded Workflows</Text>
        <Pressable style={styles.refreshBtn} onPress={() => void loadWorkflows()}>
          <Text style={styles.refreshBtnText}>{loading ? '...' : 'Refresh'}</Text>
        </Pressable>
      </View>

      {runtimeStatus ? (
        <View style={styles.card}>
          <Text style={styles.metaText}>
            Runtime Slots: {runtimeStatus.active}/{runtimeStatus.policy.max_active} active (
            {runtimeStatus.available} available) · Max Calls Ceiling:{' '}
            {runtimeStatus.policy.max_model_calls} · Timeout: {runtimeStatus.policy.timeout_s}s
          </Text>
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}
      {notice ? (
        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>{notice}</Text>
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Launch Multi-Step Task</Text>
        <TextInput
          style={styles.input}
          value={goal}
          onChangeText={setGoal}
          placeholder="Workflow goal (max 200 chars)"
          placeholderTextColor={colors.textMuted}
          maxLength={200}
        />
        <TextInput
          style={[styles.input, styles.multilineInput]}
          value={stepsText}
          onChangeText={setStepsText}
          placeholder={'Explicit steps (1-8 lines):\nSummarize device state\nSet happy face'}
          placeholderTextColor={colors.textMuted}
          multiline
        />

        <View style={styles.budgetRow}>
          <Text style={styles.metaLabel}>Max Model Calls (1-32):</Text>
          <TextInput
            style={styles.budgetInput}
            value={maxModelCalls}
            onChangeText={setMaxModelCalls}
            keyboardType="number-pad"
            maxLength={2}
          />
        </View>

        {profiles.length > 0 ? (
          <View style={styles.chipRow}>
            <Pressable
              style={[styles.chip, selectedProfileId === null && styles.chipActive]}
              onPress={() => setSelectedProfileId(null)}
            >
              <Text style={styles.chipText}>Server Active</Text>
            </Pressable>
            {profiles.map((prof) => (
              <Pressable
                key={prof.id}
                style={[styles.chip, selectedProfileId === prof.id && styles.chipActive]}
                onPress={() => setSelectedProfileId(prof.id)}
              >
                <Text style={styles.chipText}>{prof.label}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        <Pressable
          style={[styles.primaryBtn, busy && styles.btnDisabled]}
          disabled={busy}
          onPress={() => void handleLaunch()}
        >
          <Text style={styles.primaryBtnText}>{busy ? 'Submitting...' : 'Launch Workflow'}</Text>
        </Pressable>
      </View>

      {activeWorkflow ? (
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <Text style={styles.cardTitle}>{activeWorkflow.task.task_id}</Text>
            <StatusBadge
              label={activeWorkflow.task.status.toUpperCase()}
              tone={
                activeWorkflow.task.status === 'succeeded'
                  ? 'success'
                  : activeWorkflow.task.status === 'running'
                    ? 'accent'
                    : 'warning'
              }
            />
          </View>
          <Text style={styles.metaText}>
            Rev {activeWorkflow.revision} · Steps {activeWorkflow.completed_steps}/
            {activeWorkflow.total_steps} · Storage {activeWorkflow.storage}
            {activeWorkflow.model_calls
              ? ` · Model Calls ${activeWorkflow.model_calls.used}/${activeWorkflow.model_calls.limit}`
              : ''}
          </Text>
          {activeWorkflow.plan ? (
            <View style={styles.stepList}>
              <Text style={styles.goalText}>Goal: {activeWorkflow.plan.goal}</Text>
              {activeWorkflow.plan.steps.map((step, idx) => (
                <View key={`${activeWorkflow.task.task_id}-s-${idx}`} style={styles.stepRow}>
                  <StatusBadge
                    label={step.status.toUpperCase()}
                    tone={
                      step.status === 'done'
                        ? 'success'
                        : step.status === 'doing'
                          ? 'warning'
                          : 'neutral'
                    }
                  />
                  <Text style={styles.stepText}>{step.text}</Text>
                </View>
              ))}
            </View>
          ) : null}

          {activeWorkflow.task.status === 'succeeded' ? (
            <View style={styles.resultBox}>
              <View style={styles.headerRow}>
                <Text style={styles.goalText}>Complete Final Reply (Redacted)</Text>
                {finalResultLoading ? (
                  <ActivityIndicator size="small" color={colors.accent} />
                ) : null}
              </View>
              {finalResult?.state === 'AVAILABLE' ? (
                <>
                  <Text style={styles.metaText}>
                    {finalResult.text_chars} chars · {finalResult.text_bytes} UTF-8 bytes ·{' '}
                    {finalResult.storage === 'PERSISTED'
                      ? 'Persisted atomically with task outcome'
                      : 'Process-local only (cleared on restart)'}
                  </Text>
                  <Text selectable style={styles.fullResultText}>
                    {finalResult.text || '(Step returned empty text)'}
                  </Text>
                  <View style={styles.actionRow}>
                    <Pressable
                      style={styles.refreshBtn}
                      onPress={async () => {
                        await Clipboard.setStringAsync(finalResult.text);
                        setResultCopied(true);
                      }}
                    >
                      <Text style={styles.refreshBtnText}>
                        {resultCopied ? 'Copied Result' : 'Copy Complete Result'}
                      </Text>
                    </Pressable>
                  </View>
                </>
              ) : (
                <>
                  <Text style={styles.metaText}>
                    {finalResultLoading
                      ? 'Loading complete final reply...'
                      : finalResultError
                        ? `${finalResultError} Bounded summary remains viewable below.`
                        : finalResult?.state === 'NOT_READY'
                          ? 'Complete result is not ready yet; retry shortly.'
                          : 'No complete result saved for this legacy task; bounded summary shown.'}
                  </Text>
                  {activeWorkflow.task.summary ? (
                    <Text selectable style={styles.stepText}>
                      {activeWorkflow.task.summary}
                    </Text>
                  ) : null}
                  {!finalResultLoading ? (
                    <Pressable
                      style={styles.refreshBtn}
                      onPress={() => setResultReloadSeq((n) => n + 1)}
                    >
                      <Text style={styles.refreshBtnText}>Retry Result Read</Text>
                    </Pressable>
                  ) : null}
                </>
              )}
            </View>
          ) : activeWorkflow.task.summary ? (
            <Text selectable style={styles.metaText}>
              Summary: {activeWorkflow.task.summary}
            </Text>
          ) : null}

          {hasDoingStep ? (
            <Pressable
              style={styles.checkboxRow}
              onPress={() => setSkipUnconfirmed((prev) => !prev)}
            >
              <Text style={styles.warnText}>
                [{skipUnconfirmed ? 'X' : ' '}] Skip interrupted in-progress step after manual outcome review
              </Text>
            </Pressable>
          ) : null}

          <View style={styles.actionRow}>
            {activeWorkflow.task.status === 'running' ? (
              <Pressable style={styles.warnBtn} disabled={busy} onPress={() => void handleCancel()}>
                <Text style={styles.warnBtnText}>Cancel Workflow</Text>
              </Pressable>
            ) : null}
            {activeWorkflow.task.status !== 'running' && remainingCount > 0 ? (
              <Pressable
                style={styles.primaryBtn}
                disabled={busy}
                onPress={() => void handleContinue()}
              >
                <Text style={styles.primaryBtnText}>
                  Continue {remainingCount} Remaining Step(s)
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Search Retained History</Text>
        <View style={styles.actionRow}>
          <TextInput
            style={[styles.input, { flex: 1 }]}
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Goal or task ID..."
            placeholderTextColor={colors.textMuted}
            maxLength={120}
          />
          <Pressable style={styles.refreshBtn} onPress={() => void handleSearch(null)}>
            <Text style={styles.refreshBtnText}>Search</Text>
          </Pressable>
        </View>
        {searchResults ? (
          <>
            {searchResults.map((row) => (
              <Pressable
                key={`q-${row.task_id}`}
                style={styles.headerRow}
                onPress={() => void inspectWorkflow(row.task_id)}
              >
                <Text style={styles.taskId}>
                  {row.task_id} · {row.summary ?? row.status}
                </Text>
                <StatusBadge label={row.status.toUpperCase()} tone="neutral" />
              </Pressable>
            ))}
            {searchCursor ? (
              <Pressable style={styles.refreshBtn} onPress={() => void handleSearch(searchCursor)}>
                <Text style={styles.refreshBtnText}>Load More</Text>
              </Pressable>
            ) : null}
          </>
        ) : null}
      </View>

      <View style={styles.headerRow}>
        <Text style={styles.sectionSubtitle}>Recent Workflows ({recentTasks.length})</Text>
        {loading ? <ActivityIndicator size="small" color={colors.accent} /> : null}
      </View>

      {recentTasks.map((item) => (
        <Pressable
          key={item.task_id}
          style={styles.card}
          onPress={() => void inspectWorkflow(item.task_id)}
        >
          <View style={styles.headerRow}>
            <Text style={styles.taskId}>{item.task_id}</Text>
            <StatusBadge label={item.status.toUpperCase()} tone="neutral" />
          </View>
          {item.summary ? <Text style={styles.metaText}>{item.summary}</Text> : null}
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, gap: spacing.md, paddingBottom: 32 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 16, fontWeight: '800', color: colors.textPrimary },
  sectionSubtitle: { fontSize: 14, fontWeight: '700', color: colors.textPrimary },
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
  cardTitle: { fontSize: 14, fontWeight: '800', color: colors.textPrimary },
  taskId: { fontSize: 13, fontWeight: '700', color: colors.textPrimary },
  input: {
    minHeight: MIN_TOUCH_TARGET,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    fontSize: 13,
    color: colors.textPrimary,
  },
  multilineInput: { minHeight: 84, textAlignVertical: 'top' },
  budgetRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  metaLabel: { fontSize: 12, fontWeight: '600', color: colors.textSecondary },
  budgetInput: {
    width: 64,
    minHeight: 38,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.sm,
    textAlign: 'center',
    fontSize: 13,
    color: colors.textPrimary,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceAlt,
  },
  chipActive: { backgroundColor: colors.accentSoft },
  chipText: { fontSize: 12, fontWeight: '700', color: colors.textPrimary },
  primaryBtn: {
    minHeight: MIN_TOUCH_TARGET,
    backgroundColor: colors.accent,
    borderRadius: radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  primaryBtnText: { color: '#ffffff', fontWeight: '800', fontSize: 13 },
  warnBtn: {
    minHeight: MIN_TOUCH_TARGET,
    backgroundColor: colors.warning,
    borderRadius: radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  warnBtnText: { color: '#ffffff', fontWeight: '800', fontSize: 13 },
  btnDisabled: { opacity: 0.5 },
  metaText: { fontSize: 12, color: colors.textMuted },
  goalText: { fontSize: 13, fontWeight: '700', color: colors.textPrimary },
  stepList: { gap: 6 },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepText: { flex: 1, fontSize: 13, color: colors.textSecondary },
  resultBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.sm,
    padding: spacing.sm,
    gap: 6,
  },
  fullResultText: {
    fontSize: 12,
    color: colors.textPrimary,
    lineHeight: 18,
  },
  checkboxRow: { paddingVertical: 4 },
  warnText: { fontSize: 12, fontWeight: '700', color: colors.warning },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  errorBox: { backgroundColor: colors.dangerSoft, padding: spacing.md, borderRadius: radii.sm },
  errorText: { color: colors.dangerDark, fontSize: 12, fontWeight: '600' },
  noticeBox: { backgroundColor: colors.accentSoft, padding: spacing.md, borderRadius: radii.sm },
  noticeText: { color: colors.accentDark, fontSize: 12, fontWeight: '600' },
});
