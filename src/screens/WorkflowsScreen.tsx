import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import { ApiError, isDefiniteWorkflowRejection, operatorErrorMessage } from '@coco/api-client';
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
import { TaskToolTrace } from '../components/TaskToolTrace';
import { TaskHistoryPanel } from '../components/TaskHistoryPanel';
import { useCoCo } from '../context/CoCoContext';
import { colors, MIN_TOUCH_TARGET, radii, spacing } from '../theme/tokens';

const toolStatus = {
  requested: 'Requested', executed: 'Tool returned', sent: 'Sent; device effect unconfirmed',
  pending_approval: 'Awaiting approval', blocked: 'Blocked', failed: 'Failed',
};

interface WorkflowScreenProps {
  initialTaskId?: string | null;
  initialWorkflow?: WorkflowSnapshot | null;
  watchedTaskId?: string | null;
  onWatch?(snapshot: WorkflowSnapshot): void;
  onObservation?(snapshot: WorkflowSnapshot): void;
}

export function WorkflowsScreen(props: WorkflowScreenProps) {
  const { client, authRevision, mode } = useCoCo();
  const scope = useRef({ client, authRevision, mode, version: 0 });
  if (scope.current.client !== client || scope.current.authRevision !== authRevision || scope.current.mode !== mode) {
    scope.current = { client, authRevision, mode, version: scope.current.version + 1 };
  }
  return <WorkflowSession key={scope.current.version} {...props} />;
}

function WorkflowSession({ initialWorkflow, initialTaskId, watchedTaskId, onWatch, onObservation }: WorkflowScreenProps) {
  const {
    client,
    mode,
    authStore,
    authRevision,
    selectedDeviceId,
    workflowSocketRevision,
    isForeground,
  } = useCoCo();

  const [goal, setGoal] = useState('');
  const [stepsText, setStepsText] = useState('');
  const [maxModelCalls, setMaxModelCalls] = useState('8');
  const [profiles, setProfiles] = useState<AiProfileSummary[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null);
  const [reviewEachStep, setReviewEachStep] = useState(false);

  const [recentTasks, setRecentTasks] = useState<WorkflowTaskSummary[]>([]);
  const [activeWorkflow, setActiveWorkflow] = useState<WorkflowSnapshot | null>(
    initialTaskId && initialWorkflow?.task.task_id !== initialTaskId ? null : initialWorkflow ?? null);
  const requestedTask = useRef(initialTaskId).current;
  const publish = useRef(onObservation); publish.current = onObservation;
  const [runtimeStatus, setRuntimeStatus] = useState<WorkflowRuntimeStatus | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<WorkflowQueryItem[] | null>(null);
  const [searchCursor, setSearchCursor] = useState<string | null>(null);
  const [reviewedCheckpoint, setReviewedCheckpoint] = useState<string | null>(null);
  const checkpointKey = activeWorkflow ? `${activeWorkflow.task.task_id}:${activeWorkflow.revision}` : null;
  const skipUnconfirmed = checkpointKey !== null && reviewedCheckpoint === checkpointKey;
  const [unknownRequest, setUnknownRequest] = useState<string | null>(null);
  const [observedAt, setObservedAt] = useState<number | null>(null);
  const mounted = useRef(true), foreground = useRef(isForeground); foreground.current = isForeground;
  const generation = useRef(authStore.getRevision()).current;
  const read = useRef<AbortController | null>(null), mutation = useRef<AbortController | null>(null);
  const selected = useRef(activeWorkflow); selected.current = activeWorkflow;
  const queuedHint = useRef(false), refreshCurrent = useRef<() => Promise<void>>(async () => {});
  const current = useCallback(() => mounted.current && authStore.getRevision() === generation, [authStore, generation]);
  const ready = Boolean(client && (mode === 'mock' || authStore.hasToken('console')) && isForeground);

  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; read.current?.abort(); mutation.current?.abort(); };
  }, []);
  useEffect(() => {
    if (!isForeground) { read.current?.abort(); mutation.current?.abort(); queuedHint.current = false; }
  }, [isForeground]);

  async function bounded<T>(controller: AbortController, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined, abort!: () => void;
    const interrupted = new Promise<never>((_, reject) => {
      abort = () => reject(new Error('Workflow request cancelled'));
      controller.signal.addEventListener('abort', abort, { once: true });
      if (controller.signal.aborted) abort();
      timer = setTimeout(() => { controller.abort(); reject(new Error('Workflow request timed out')); }, 10000);
    });
    try { return await Promise.race([operation(controller.signal), interrupted]); }
    finally { clearTimeout(timer); controller.signal.removeEventListener('abort', abort); }
  }
  const show = (workflow: WorkflowSnapshot) => {
    selected.current = workflow; setActiveWorkflow(workflow); setObservedAt(Date.now());
    publish.current?.(workflow);
  };
  const finishRead = (controller: AbortController) => {
    if (read.current !== controller) return;
    read.current = null;
    if (!current()) return;
    setLoading(false);
    if (queuedHint.current && foreground.current) {
      queuedHint.current = false; void refreshCurrent.current();
    }
  };

  const refreshProgress = useCallback(async () => {
    const task = selected.current;
    if (!client || !foreground.current || !current() || !task) return;
    if (read.current) { queuedHint.current = true; return; }
    const controller = new AbortController(); read.current = controller; setLoading(true);
    try {
      const detail = await bounded(controller, signal => client.getWorkflow(task.task.task_id, signal));
      if (current() && !controller.signal.aborted && selected.current?.task.task_id === task.task.task_id) { show(detail); setReadError(null); }
    } catch {
      if (current() && foreground.current) setReadError('Progress unavailable. Showing the last observation; no work was restarted.');
    } finally { finishRead(controller); }
  }, [client, current]);
  refreshCurrent.current = refreshProgress;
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
    if (!client || !foreground.current || !current() || read.current) return;
    if (mode === 'live' && !authStore.hasToken('console')) {
      setRecentTasks([]);
      setActiveWorkflow(null);
      return;
    }
    const controller = new AbortController(); read.current = controller; setLoading(true);
    try {
      const [recent, profileCat, rt] = await bounded(controller, signal => Promise.all([
        client.recentWorkflows(signal), client.aiProfiles(signal).catch(() => null), client.workflowRuntime(signal).catch(() => null),
      ]));
      if (!current() || controller.signal.aborted) return;
      setRecentTasks(recent.tasks);
      setRuntimeStatus(rt);
      if (profileCat) {
        setProfiles(profileCat.profiles);
      }
      setReadError(null);
      if (selected.current) queuedHint.current = true;
      else if (requestedTask || recent.tasks.length > 0) {
        const first = await bounded(controller, signal => client.getWorkflow(requestedTask ?? recent.tasks[0].task_id, signal));
        if (current() && !controller.signal.aborted && !selected.current) show(first);
      }
    } catch (err) {
      if (current() && foreground.current) setReadError(operatorErrorMessage(err, 'Unable to load workflows.'));
    } finally { finishRead(controller); }
  }, [client, mode, authStore, current, requestedTask]);

  useEffect(() => {
    void loadWorkflows();
  }, [loadWorkflows, isForeground]);
  useEffect(() => { if (workflowSocketRevision > 0 && isForeground) void refreshProgress(); }, [workflowSocketRevision, isForeground, refreshProgress]);
  useEffect(() => {
    if (!isForeground || !activeWorkflow || !['admitted', 'running'].includes(activeWorkflow.task.status)) return;
    const timer = setTimeout(() => void refreshProgress(), readError ? 5000 : 2500);
    return () => clearTimeout(timer);
  }, [activeWorkflow, loading, readError, isForeground, refreshProgress]);

  const inspectWorkflow = async (taskId: string) => {
    if (!client || !ready || !current() || read.current || mutation.current) return;
    const controller = new AbortController(); read.current = controller; setLoading(true);
    setReviewedCheckpoint(null);
    try {
      const detail = await bounded(controller, signal => client.getWorkflow(taskId, signal));
      if (current() && !controller.signal.aborted) { show(detail); setReadError(null); }
    } catch (err) {
      if (current()) setReadError(operatorErrorMessage(err, 'Could not inspect workflow checkpoint.'));
    } finally { finishRead(controller); }
  };

  const handleSearch = async (appendCursor?: string | null) => {
    if (!client || !ready || !current() || read.current) return;
    const controller = new AbortController(); read.current = controller; setLoading(true);
    try {
      const page = await bounded(controller, signal => client.queryWorkflows({
        query: searchQuery.trim() || undefined,
        limit: 10,
        cursor: appendCursor ?? undefined,
      }, signal));
      if (!current() || controller.signal.aborted) return;
      setSearchResults((prev) =>
        appendCursor && prev ? [...prev, ...page.tasks] : page.tasks,
      );
      setSearchCursor(page.has_more ? page.next_cursor : null);
      setReadError(null);
    } catch (err) {
      if (current()) setReadError(operatorErrorMessage(err, 'Workflow search unavailable.'));
    } finally { finishRead(controller); }
  };

  const handleLaunch = async () => {
    if (!client || !ready || !current() || mutation.current || unknownRequest) return;
    const cleanGoal = goal.trim();
    const steps = stepsText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (!cleanGoal || Array.from(cleanGoal).length > 200 || steps.length === 0 || steps.length > 8 || steps.some(step => Array.from(step).length > 180)) {
      setError('Provide a goal and between 1 and 8 explicit steps (one per line).');
      return;
    }
    const parsedBudget = Number(maxModelCalls);
    if (!Number.isInteger(parsedBudget) || parsedBudget < 1 || parsedBudget > 32) { setError('Model call allowance must be between 1 and 32.'); return; }

    setBusy(true);
    setError(null);
    setNotice(null);
    const controller = new AbortController(); mutation.current = controller;
    let requestId: string | null = null;
    try {
      const id = generateChatRequestId(); requestId = id;
      const receipt = await bounded(controller, signal => client.launchWorkflow({
        goal: cleanGoal,
        steps,
        request_id: id,
        max_model_calls: parsedBudget,
        model_profile_id: selectedProfileId,
        device_id: selectedDeviceId,
        ...(reviewEachStep ? { review_each_step: true } : {}),
      }, signal));
      if (!current()) return;
      if (controller.signal.aborted) { setUnknownRequest(id); return; }
      if (receipt.state === 'STOP_BYPASSED') {
        setNotice('Request handed to the independent STOP path. No workflow started; check device state.');
        return;
      }
      const snap = receipt.workflow;
      show(snap);
      setGoal('');
      setStepsText('');
      setNotice(
        receipt.state === 'RETAINED' ? 'Opened the original request; no work was repeated.' : `Workflow ${snap.task.task_id} received. Leaving this page does not cancel it.`,
      );
    } catch (err) {
      if (current()) {
        const unknown = Boolean(requestId) && !isDefiniteWorkflowRejection(err);
        setUnknownRequest(unknown ? requestId : null);
        setError(unknown ? 'Launch receipt not confirmed. Look up the original request before submitting more work.' : operatorErrorMessage(err, 'Workflow was not accepted.'));
      }
    } finally {
      if (mutation.current === controller) mutation.current = null;
      if (current()) { setBusy(false); void loadWorkflows(); }
    }
  };

  const handleCancel = async () => {
    if (!client || !ready || !current() || !activeWorkflow || mutation.current) return;
    const controller = new AbortController(); mutation.current = controller;
    setBusy(true);
    setError(null);
    try {
      const updated = await bounded(controller, signal => client.cancelWorkflow(activeWorkflow.task.task_id, signal));
      if (!current() || controller.signal.aborted) return;
      show(updated);
      setNotice(
        updated.cancellation_requested
          ? 'Cancellation requested. Already-issued approvals or device STOP remain independent.'
          : 'Workflow is no longer running locally.',
      );
    } catch (err) {
      if (current()) setError(operatorErrorMessage(err, 'Cancellation receipt not confirmed. Refresh the task.'));
    } finally {
      if (mutation.current === controller) mutation.current = null;
      if (current()) setBusy(false);
    }
  };

  const handleContinue = async () => {
    if (!client || !ready || !current() || !activeWorkflow?.plan || mutation.current || unknownRequest
      || ['admitted', 'running'].includes(activeWorkflow.task.status) || (hasDoingStep && !skipUnconfirmed)) return;
    const plan = activeWorkflow.plan;
    const remaining = plan.steps
      .filter((step) => step.status === 'todo')
      .map((step) => step.text);
    if (remaining.length === 0) {
      setError('No unstarted (todo) steps remain in this workflow.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    const controller = new AbortController(); mutation.current = controller;
    let requestId: string | null = null;
    try {
      const id = generateChatRequestId(); requestId = id;
      const receipt = await bounded(controller, signal => client.continueWorkflow(activeWorkflow.task.task_id, {
        goal: plan.goal,
        steps: remaining,
        request_id: id,
        expected_revision: activeWorkflow.revision,
        skip_unconfirmed_step: skipUnconfirmed,
        max_model_calls: activeWorkflow.model_calls?.limit ?? 8,
        model_profile_id: selectedProfileId ?? activeWorkflow.requested_profile_id,
        device_id: selectedDeviceId,
        ...(reviewEachStep || activeWorkflow.review_each_step ? { review_each_step: true } : {}),
      }, signal));
      if (!current()) return;
      if (controller.signal.aborted) { setUnknownRequest(id); return; }
      if (receipt.state === 'STOP_BYPASSED') {
        setNotice('Request handed to the independent STOP path. No continuation started; check device state.');
        return;
      }
      const continued = receipt.workflow;
      show(continued);
      setReviewedCheckpoint(null);
      setNotice(`Continued remaining steps in new workflow ${continued.task.task_id}.`);
    } catch (err) {
      if (current()) {
        const unknown = Boolean(requestId) && !isDefiniteWorkflowRejection(err);
        setUnknownRequest(unknown ? requestId : null);
        setError(unknown ? 'Continuation receipt not confirmed. Look up the original request before continuing again.' : operatorErrorMessage(err, 'Workflow continuation rejected.'));
      }
    } finally {
      if (mutation.current === controller) mutation.current = null;
      if (current()) { setBusy(false); void loadWorkflows(); }
    }
  };

  const hasDoingStep = Boolean(
    activeWorkflow?.plan?.steps.some((step) => step.status === 'doing'),
  );
  const remainingCount =
    activeWorkflow?.plan?.steps.filter((step) => step.status === 'todo').length ?? 0;

  const resolveUnknown = async () => {
    if (!client || !ready || !current() || mutation.current || !unknownRequest) return;
    const controller = new AbortController(); mutation.current = controller; setBusy(true);
    try {
      const workflow = await bounded(controller, signal => client.getWorkflowByRequest(unknownRequest, signal));
      if (!current() || controller.signal.aborted) return;
      show(workflow); setUnknownRequest(null); setError(null); setNotice('Found the original request. No work was repeated.');
    } catch {
      if (current()) setError('No readable retained request found. Check history; absence does not prove no tools ran.');
    } finally {
      if (mutation.current === controller) mutation.current = null;
      if (current()) setBusy(false);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Bounded Workflows</Text>
        <Pressable style={styles.refreshBtn} disabled={!ready || loading} onPress={() => void loadWorkflows()}>
          <Text style={styles.refreshBtnText}>{loading ? '...' : 'Refresh'}</Text>
        </Pressable>
      </View>
      {!ready ? <Text style={styles.metaText}>Set Console access in Settings to read and manage your tasks.</Text> : null}

      {runtimeStatus ? (
        <View style={styles.card}>
          <Text style={styles.metaText}>
            Runtime Slots: {runtimeStatus.active}/{runtimeStatus.policy.max_active} active (
            {runtimeStatus.available} available) · Max Calls Ceiling:{' '}
            {runtimeStatus.policy.max_model_calls} · Timeout: {runtimeStatus.policy.timeout_s}s
          </Text>
        </View>
      ) : null}

      {error || readError ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error ?? readError}</Text>
        </View>
      ) : null}
      {notice ? (
        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>{notice}</Text>
        </View>
      ) : null}
      {unknownRequest ? <View style={styles.card}>
        <Text style={styles.cardTitle}>Request outcome not confirmed</Text>
        <Text style={styles.metaText}>Look up the original request without starting it again. If this server cannot find it, check retained history before submitting new work.</Text>
        <Pressable style={styles.primaryBtn} disabled={busy || !ready} onPress={() => void resolveUnknown()}>
          <Text style={styles.primaryBtnText}>Find Original Request</Text>
        </Pressable>
        <Pressable style={styles.refreshBtn} disabled={busy || !ready} onPress={() => { setUnknownRequest(null); setError(null); }}>
          <Text style={styles.refreshBtnText}>I checked history; allow a new request</Text>
        </Pressable>
      </View> : null}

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

        <Pressable style={styles.checkboxRow} accessibilityRole="checkbox" accessibilityState={{ checked: reviewEachStep, disabled: busy }}
          disabled={busy} onPress={() => setReviewEachStep(value => !value)}>
          <Text style={styles.metaLabel}>[{reviewEachStep ? 'X' : ' '}] Pause after each returned step</Text>
        </Pressable>
        <Text style={styles.metaText}>A reviewed continuation contains only unstarted steps. An enabled step-review policy stays with the continued task.</Text>

        <Pressable
          style={[styles.primaryBtn, (busy || !ready || Boolean(unknownRequest)) && styles.btnDisabled]}
          disabled={busy || !ready || Boolean(unknownRequest)}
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
          {onWatch ? <Pressable style={styles.refreshBtn} disabled={!ready || watchedTaskId === activeWorkflow.task.task_id}
            accessibilityRole="button" onPress={() => { if (current()) onWatch(activeWorkflow); }}>
            <Text style={styles.refreshBtnText}>{watchedTaskId === activeWorkflow.task.task_id ? 'Following across tabs' : 'Follow across tabs'}</Text>
          </Pressable> : null}
          <Text style={styles.metaText}>
            Rev {activeWorkflow.revision} · Steps {activeWorkflow.completed_steps}/
            {activeWorkflow.total_steps} · Storage {activeWorkflow.storage}
            {activeWorkflow.model_calls
              ? ` · Model Calls ${activeWorkflow.model_calls.used}/${activeWorkflow.model_calls.limit}`
              : ''}
          </Text>
          <View style={styles.progressTrack} accessibilityRole="progressbar"
            accessibilityLabel="Workflow steps returned" accessibilityValue={{ min: 0, max: activeWorkflow.total_steps, now: activeWorkflow.completed_steps }}>
            <View style={[styles.progressFill, { width: `${activeWorkflow.total_steps ? 100 * activeWorkflow.completed_steps / activeWorkflow.total_steps : 0}%` as `${number}%` }]} />
          </View>
          {observedAt ? <Text style={styles.metaText}>Last read {new Date(observedAt).toLocaleTimeString()} · {loading ? 'Refreshing' : 'Observed checkpoint'}</Text> : null}
          <Text style={styles.metaText}>Requested model: {activeWorkflow.requested_profile_id ?? 'Server route'} · Last saved response model: {activeWorkflow.response_profile_id ?? 'Not observed'}</Text>
          {activeWorkflow.tool_activity ? <View style={styles.observationBox}>
            <Text style={styles.metaLabel}>{activeWorkflow.tool_activity.source === 'LIVE' ? 'Live process observation' : 'Saved tool observation'}</Text>
            <Text selectable style={styles.resultText}>{activeWorkflow.tool_activity.tool} · {toolStatus[activeWorkflow.tool_activity.status]}</Text>
            <Text style={styles.metaText}>Tool {activeWorkflow.tool_activity.step_index} · A returned tool does not confirm a physical effect.</Text>
          </View> : null}
          {activeWorkflow.model_usage ? <View style={styles.observationBox}>
            <Text style={styles.metaLabel}>{activeWorkflow.model_usage.source === 'LIVE' ? 'Current' : 'Saved'} provider-reported usage</Text>
            <Text style={styles.resultText}>{activeWorkflow.model_usage.total_tokens === null ? 'Token count unknown' : `${activeWorkflow.model_usage.total_tokens.toLocaleString()} reported tokens`}</Text>
            <Text style={styles.metaText}>{activeWorkflow.model_usage.reported_calls}/{activeWorkflow.model_usage.provider_calls} responses with usage · {activeWorkflow.model_usage.coverage}</Text>
            <Text style={styles.metaText}>Failed requests and unreported provider charges may be absent. Attempts are counted separately above.</Text>
          </View> : null}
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
          {typeof activeWorkflow.task.result_summary === 'string' && activeWorkflow.task.result_summary ? <View style={styles.observationBox}>
            <Text style={styles.metaLabel}>Latest saved response</Text>
            <Text selectable style={styles.resultText}>{activeWorkflow.task.result_summary}</Text>
          </View> : null}
          {activeWorkflow.task.error_category === 'WORKFLOW_STEP_REVIEW_REQUIRED' ? <Text style={styles.warnText}>Step response saved. Review it before continuing the remaining steps.</Text> : null}
          {activeWorkflow.review_each_step ? <Text style={styles.metaText}>Step review is enabled and inherited by continuations.</Text> : null}
          <TaskToolTrace taskId={activeWorkflow.task.task_id} />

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
              accessibilityRole="checkbox" accessibilityState={{ checked: skipUnconfirmed }}
              onPress={() => setReviewedCheckpoint(skipUnconfirmed ? null : checkpointKey)}
            >
              <Text style={styles.warnText}>
                [{skipUnconfirmed ? 'X' : ' '}] Skip interrupted in-progress step after manual outcome review
              </Text>
            </Pressable>
          ) : null}

          <View style={styles.actionRow}>
            {['admitted', 'running'].includes(activeWorkflow.task.status) ? (
              <Pressable style={styles.warnBtn} disabled={busy || !ready} onPress={() => void handleCancel()}>
                <Text style={styles.warnBtnText}>Cancel Workflow</Text>
              </Pressable>
            ) : null}
            {!['admitted', 'running'].includes(activeWorkflow.task.status) && remainingCount > 0 ? (
              <Pressable
                style={styles.primaryBtn}
                disabled={busy || !ready || loading || Boolean(unknownRequest) || (hasDoingStep && !skipUnconfirmed)}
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

      <TaskHistoryPanel />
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
  checkboxRow: { paddingVertical: 4, minHeight: MIN_TOUCH_TARGET, justifyContent: 'center' },
  progressTrack: { height: 6, borderRadius: radii.pill, backgroundColor: colors.surfaceAlt, overflow: 'hidden' },
  progressFill: { height: 6, backgroundColor: colors.accent, borderRadius: radii.pill },
  observationBox: { padding: spacing.sm, gap: spacing.xs, borderRadius: radii.sm, backgroundColor: colors.surfaceAlt },
  resultText: { color: colors.textPrimary, fontSize: 14, lineHeight: 21 },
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
  warnText: { fontSize: 12, fontWeight: '700', color: colors.warning },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  errorBox: { backgroundColor: colors.dangerSoft, padding: spacing.md, borderRadius: radii.sm },
  errorText: { color: colors.dangerDark, fontSize: 12, fontWeight: '600' },
  noticeBox: { backgroundColor: colors.accentSoft, padding: spacing.md, borderRadius: radii.sm },
  noticeText: { color: colors.accentDark, fontSize: 12, fontWeight: '600' },
});
