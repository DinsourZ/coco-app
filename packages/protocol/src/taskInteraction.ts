export const EXECUTION_STATES = [
  'WAITING_APPROVAL',
  'EXECUTION_PENDING',
  'EXECUTING',
  'EXECUTION_COMPLETED',
  'EXECUTION_FAILED',
  'CANCELLED_BEFORE_EXECUTION',
  'UNCERTAIN',
  'REJECTED',
  'EXPIRED',
  'WITHDRAWN',
] as const;

export type ExecutionState = (typeof EXECUTION_STATES)[number];
export type InteractionState =
  | ExecutionState
  | 'MODEL_RUNNING'
  | 'RESPONSE_READY'
  | 'FAILED'
  | 'CANCELLED'
  | 'UNKNOWN'
  | 'PARTIAL';

export interface TaskInteractionApproval {
  approval_id: string;
  tool: string;
  status: string;
  decision: string;
  execution: ExecutionState;
  created_at: number;
  expires_at: number;
  decided_at: number | null;
  step_id: string;
  step_index: number;
  round_index: number;
  interaction_id: string | null;
  conversation_id: string | null;
  result_summary: string | null;
  withdrawable: boolean;
}

export interface TaskInteraction {
  schema_version: 1;
  scope: 'CURRENT_OWNER_RETAINED';
  task_id: string;
  request_status: string;
  interaction_state: InteractionState;
  generated_at: number;
  task_storage: 'PERSISTED' | 'PROCESS_LOCAL';
  approval_storage: 'PERSISTED' | 'PROCESS_LOCAL';
  interaction_id: string | null;
  conversation_id: string | null;
  correlation: 'COMPLETE' | 'CONFLICT' | 'LEGACY_OR_NO_APPROVAL';
  has_more: boolean;
  approvals: TaskInteractionApproval[];
  effects_confirmed: false;
  automatic_resume: false;
  new_summary_allowed: boolean;
}

const ALL_STATES = new Set<string>([
  ...EXECUTION_STATES,
  'MODEL_RUNNING',
  'RESPONSE_READY',
  'FAILED',
  'CANCELLED',
  'UNKNOWN',
  'PARTIAL',
]);

function isObj(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asNonNegNum(value: unknown): number {
  if (typeof value === 'bigint') {
    return value >= 0n && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : NaN;
  }
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : NaN;
}

function isRef(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(value);
}

function isOptRef(value: unknown): boolean {
  return value === null || isRef(value);
}

function isOptInteraction(value: unknown): boolean {
  return value === null || (typeof value === 'string' && /^[0-9a-f]{32}$/.test(value));
}

export function readTaskInteraction(value: unknown, expectedTaskId: string): TaskInteraction {
  const invalid = (): never => {
    throw new Error('Invalid interaction observation');
  };
  if (
    !isObj(value) ||
    asNonNegNum(value.schema_version) !== 1 ||
    value.scope !== 'CURRENT_OWNER_RETAINED' ||
    value.task_id !== expectedTaskId ||
    !['admitted', 'running', 'succeeded', 'failed', 'cancelled', 'uncertain'].includes(
      String(value.request_status),
    ) ||
    !ALL_STATES.has(String(value.interaction_state)) ||
    !Number.isFinite(asNonNegNum(value.generated_at)) ||
    !['PERSISTED', 'PROCESS_LOCAL'].includes(String(value.task_storage)) ||
    !['PERSISTED', 'PROCESS_LOCAL'].includes(String(value.approval_storage)) ||
    !isOptInteraction(value.interaction_id) ||
    !isOptRef(value.conversation_id) ||
    !['COMPLETE', 'CONFLICT', 'LEGACY_OR_NO_APPROVAL'].includes(String(value.correlation)) ||
    typeof value.has_more !== 'boolean' ||
    !Array.isArray(value.approvals) ||
    value.approvals.length > 64 ||
    value.effects_confirmed !== false ||
    value.automatic_resume !== false ||
    typeof value.new_summary_allowed !== 'boolean'
  ) {
    return invalid();
  }

  const approvals: TaskInteractionApproval[] = value.approvals.map((raw) => {
    if (!isObj(raw)) return invalid();
    const createdAt = asNonNegNum(raw.created_at);
    const expiresAt = asNonNegNum(raw.expires_at);
    const decidedAt = raw.decided_at === null ? null : asNonNegNum(raw.decided_at);
    const stepIndex = asNonNegNum(raw.step_index);
    const roundIndex = asNonNegNum(raw.round_index);
    if (
      !isRef(raw.approval_id) ||
      typeof raw.tool !== 'string' ||
      !/^[A-Za-z0-9._-]{1,128}$/.test(raw.tool) ||
      !['pending', 'approved', 'rejected', 'expired', 'executed', 'failed', 'withdrawn'].includes(
        String(raw.status),
      ) ||
      !['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'WITHDRAWN', 'UNKNOWN'].includes(
        String(raw.decision),
      ) ||
      !EXECUTION_STATES.includes(raw.execution as ExecutionState) ||
      !Number.isFinite(createdAt) ||
      !Number.isFinite(expiresAt) ||
      (decidedAt !== null && !Number.isFinite(decidedAt)) ||
      typeof raw.step_id !== 'string' ||
      !/^step-[0-9a-f]{32}$/.test(raw.step_id) ||
      !Number.isInteger(stepIndex) ||
      stepIndex < 1 ||
      stepIndex > 64 ||
      !Number.isInteger(roundIndex) ||
      roundIndex > 4 ||
      !isOptInteraction(raw.interaction_id) ||
      !isOptRef(raw.conversation_id) ||
      (raw.result_summary !== null &&
        (typeof raw.result_summary !== 'string' ||
          Array.from(raw.result_summary).length > 300)) ||
      typeof raw.withdrawable !== 'boolean' ||
      (raw.withdrawable && raw.status !== 'pending')
    ) {
      return invalid();
    }
    return {
      approval_id: raw.approval_id,
      tool: raw.tool,
      status: String(raw.status),
      decision: String(raw.decision),
      execution: raw.execution as ExecutionState,
      created_at: createdAt,
      expires_at: expiresAt,
      decided_at: decidedAt,
      step_id: raw.step_id,
      step_index: stepIndex,
      round_index: roundIndex,
      interaction_id: raw.interaction_id as string | null,
      conversation_id: raw.conversation_id as string | null,
      result_summary: raw.result_summary as string | null,
      withdrawable: raw.withdrawable,
    };
  });

  if (
    new Set(approvals.map((ap) => ap.approval_id)).size !== approvals.length ||
    (value.new_summary_allowed &&
      (value.has_more ||
        value.correlation === 'CONFLICT' ||
        approvals.some((ap) => ['pending', 'approved'].includes(ap.status)))) ||
    (value.has_more && value.interaction_state !== 'UNKNOWN') ||
    (value.correlation === 'CONFLICT' && value.interaction_state !== 'UNKNOWN') ||
    (value.correlation === 'COMPLETE' &&
      (!value.interaction_id ||
        !value.conversation_id ||
        !approvals.length ||
        approvals.some(
          (ap) =>
            ap.interaction_id !== value.interaction_id ||
            ap.conversation_id !== value.conversation_id,
        )))
  ) {
    return invalid();
  }

  return {
    schema_version: 1,
    scope: 'CURRENT_OWNER_RETAINED',
    task_id: expectedTaskId,
    request_status: String(value.request_status),
    interaction_state: value.interaction_state as InteractionState,
    generated_at: asNonNegNum(value.generated_at),
    task_storage: value.task_storage as TaskInteraction['task_storage'],
    approval_storage: value.approval_storage as TaskInteraction['approval_storage'],
    interaction_id: value.interaction_id as string | null,
    conversation_id: value.conversation_id as string | null,
    correlation: value.correlation as TaskInteraction['correlation'],
    has_more: value.has_more,
    approvals,
    effects_confirmed: false,
    automatic_resume: false,
    new_summary_allowed: value.new_summary_allowed,
  };
}
