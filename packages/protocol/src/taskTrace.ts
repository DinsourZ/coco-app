// Adapted from CoCo OS platform/web/src/api/taskTrace.ts (MIT).
// Pure retained-record decoding; no execution or browser-specific transport.
export type TraceStepStatus = 'started' | 'executed' | 'sent' | 'pending_approval' | 'blocked' | 'failed' | 'cancelled_before_execution' | 'uncertain'
type Role = 'console' | 'device' | 'audit' | 'approver'
export interface TraceActor {
  origin: 'CONSOLE' | 'VOICE' | 'DIRECT' | 'UNKNOWN'
  actor_role: Role | null
  actor_kind: 'CREDENTIAL' | 'DEVICE_RUNTIME' | 'UNATTRIBUTED'
  actor_fingerprint: string | null
  selected_device_id: string | null
  bound_device_id: string | null
  bound_generation: number | null
  voice_trace_id: string | null
}
export interface TaskTraceStep {
  step_id: string
  step_index: number
  round_index: number
  tool: string
  category: 'safe' | 'approval' | 'blocked'
  origin: TraceActor
  started_at: number | null
  finished_at: number | null
  status: TraceStepStatus
  reason_code: string | null
  approval_id: string | null
  approval: {
    status: 'pending' | 'approved' | 'rejected' | 'expired' | 'withdrawn' | 'executed' | 'failed' | 'unknown'
    decision: string | null
    decided_at: number | null
    requester_role: Role | null
    requester_fingerprint: string | null
    approver_role: Role | null
    approver_fingerprint: string | null
    actor_role?: Role | null
    actor_fingerprint?: string | null
    requester_subject?: string
    approver_subject?: string
    actor_subject?: string
  } | null
}
export interface TaskTrace {
  schema_version: 1
  task_id: string
  scope: 'RETAINED_AUDIT'
  storage: 'PERSISTENT' | 'PROCESS_LOCAL'
  generated_at: number
  coverage: 'RETAINED_ONLY' | 'INCOMPLETE' | 'UNAVAILABLE'
  coverage_reasons: string[]
  truncated: boolean
  steps: TaskTraceStep[]
}

const fail = (): never => { throw new Error('Invalid task trace response') }
const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : fail()
const choice = <T extends string>(value: unknown, allowed: readonly T[]): T =>
  typeof value === 'string' && allowed.includes(value as T) ? value as T : fail()
const string = (value: unknown, pattern: RegExp): string =>
  typeof value === 'string' && pattern.test(value) ? value : fail()
const integer = (value: unknown, min: number, max: number): number => {
  const n = typeof value === 'bigint' && value >= BigInt(min) && value <= BigInt(max) ? Number(value) : value
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max ? n : fail()
}
const time = (value: unknown): number => {
  const n = typeof value === 'bigint' && value >= 0n && value <= 253402300799n ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 253402300799 ? n : fail()
}
const nullable = <T,>(value: unknown, parse: (item: unknown) => T): T | null => value === null ? null : parse(value)
const role = (value: unknown): Role => choice(value, ['console', 'device', 'audit', 'approver'])
const fingerprint = (value: unknown) => string(value, /^sha256:[a-f0-9]{16}$/)
const identifier = (value: unknown) => string(value, /^[A-Za-z0-9._-]{1,128}$/)
export const validTaskTraceId = (value: string): boolean => /^[A-Za-z0-9._-]{1,128}$/.test(value)

export function readTaskTrace(raw: unknown, expectedId: string): TaskTrace {
  const value = object(raw)
  if (integer(value.schema_version, 1, 1) !== 1 || value.task_id !== expectedId || value.scope !== 'RETAINED_AUDIT'
    || typeof value.truncated !== 'boolean' || !Array.isArray(value.steps) || value.steps.length > 64
    || !Array.isArray(value.coverage_reasons) || value.coverage_reasons.length > 16) return fail()
  const ids = new Set<string>()
  let lastIndex = 0
  const steps = value.steps.map((rawStep): TaskTraceStep => {
    const step = object(rawStep), origin = object(step.origin)
    const id = string(step.step_id, /^step-[a-f0-9]{32}$/)
    const index = integer(step.step_index, 1, 64)
    if (ids.has(id) || index <= lastIndex) return fail()
    ids.add(id); lastIndex = index
    const actor: TraceActor = {
      origin: choice(origin.origin, ['CONSOLE', 'VOICE', 'DIRECT', 'UNKNOWN']),
      actor_role: nullable(origin.actor_role, role), actor_kind: choice(origin.actor_kind, ['CREDENTIAL', 'DEVICE_RUNTIME', 'UNATTRIBUTED']),
      actor_fingerprint: nullable(origin.actor_fingerprint, fingerprint),
      selected_device_id: nullable(origin.selected_device_id, value => string(value, /^[A-Za-z0-9._-]{1,64}$/)),
      bound_device_id: nullable(origin.bound_device_id, value => string(value, /^[A-Za-z0-9._-]{1,64}$/)),
      bound_generation: nullable(origin.bound_generation, value => integer(value, 1, Number.MAX_SAFE_INTEGER)),
      voice_trace_id: nullable(origin.voice_trace_id, value => string(value, /^tr-[a-f0-9]{16}$/)),
    }
    if ((actor.bound_device_id === null) !== (actor.bound_generation === null)
      || (actor.actor_kind === 'CREDENTIAL' && (!actor.actor_role || !actor.actor_fingerprint))
      || (actor.actor_kind !== 'CREDENTIAL' && actor.actor_fingerprint !== null)
      || actor.origin !== 'CONSOLE'
      || actor.actor_role !== 'console' || actor.actor_kind === 'DEVICE_RUNTIME'
      || actor.voice_trace_id !== null) return fail()
    let approval: TaskTraceStep['approval'] = null
    if (step.approval !== null) {
      const observed = object(step.approval)
      approval = {
        status: choice(observed.status, ['pending', 'approved', 'rejected', 'expired', 'withdrawn', 'executed', 'failed', 'unknown']),
        decision: nullable(observed.decision, value => choice(value, ['pending', 'approved', 'rejected', 'expired', 'withdrawn', 'integrity_rejected', 'cancelled_before_execution', 'unknown'])),
        decided_at: nullable(observed.decided_at, time),
        requester_role: nullable(observed.requester_role, role), requester_fingerprint: nullable(observed.requester_fingerprint, fingerprint),
        approver_role: nullable(observed.approver_role, role), approver_fingerprint: nullable(observed.approver_fingerprint, fingerprint),
        ...(observed.actor_role === undefined && observed.actor_fingerprint === undefined ? {} : {
          actor_role: nullable(observed.actor_role, role), actor_fingerprint: nullable(observed.actor_fingerprint, fingerprint),
        }),
        ...(observed.requester_subject === undefined ? {} : { requester_subject: string(observed.requester_subject, /^sub-[a-f0-9]{32}$/) }),
        ...(observed.approver_subject === undefined ? {} : { approver_subject: string(observed.approver_subject, /^sub-[a-f0-9]{32}$/) }),
        ...(observed.actor_subject === undefined ? {} : { actor_subject: string(observed.actor_subject, /^sub-[a-f0-9]{32}$/) }),
      }
      if ((approval.requester_subject !== undefined && approval.requester_role !== 'console')
        || (approval.approver_subject !== undefined && (!approval.requester_subject || approval.approver_role !== 'approver'
          || approval.approver_subject === approval.requester_subject))
        || (approval.actor_subject !== undefined && (!approval.requester_subject || approval.actor_role !== 'console'))) return fail()
      if ((approval.status === 'withdrawn' || approval.decision === 'withdrawn')
          && (approval.status !== 'withdrawn' || approval.decision !== 'withdrawn' || approval.decided_at === null
            || approval.requester_role !== 'console' || approval.requester_fingerprint === null
            || approval.actor_role !== 'console' || !approval.actor_fingerprint
            || (approval.requester_subject === undefined ? approval.actor_fingerprint !== approval.requester_fingerprint
              : approval.actor_subject !== approval.requester_subject)
            || approval.approver_role !== null || approval.approver_fingerprint !== null || approval.approver_subject !== undefined)) return fail()
    }
    const approvalId = nullable(step.approval_id, identifier)
    if (approval && approvalId === null) return fail()
    if (approval && (approval.requester_role !== actor.actor_role
      || (actor.actor_kind === 'CREDENTIAL' && approval.requester_fingerprint !== actor.actor_fingerprint))) return fail()
    return { step_id: id, step_index: index, round_index: integer(step.round_index, 0, 4),
      tool: string(step.tool, /^[A-Za-z0-9_-]{1,128}$/), category: choice(step.category, ['safe', 'approval', 'blocked']),
      origin: actor, started_at: nullable(step.started_at, time), finished_at: nullable(step.finished_at, time),
      status: choice(step.status, ['started', 'executed', 'sent', 'pending_approval', 'blocked', 'failed', 'cancelled_before_execution', 'uncertain']),
      reason_code: nullable(step.reason_code, value => string(value, /^[A-Z0-9_]{1,64}$/)), approval_id: approvalId, approval }
  })
  const coverage = choice(value.coverage, ['RETAINED_ONLY', 'INCOMPLETE', 'UNAVAILABLE'])
  const reasons = value.coverage_reasons.map(value => choice(value, ['LIMIT_REACHED', 'TERMINAL_OBSERVATION_MISSING',
    'NO_RETAINED_LINKED_EVIDENCE', 'STORE_UNAVAILABLE', 'START_OBSERVATION_MISSING']))
  if (new Set(reasons).size !== reasons.length
    || (value.truncated && (coverage !== 'INCOMPLETE' || !reasons.includes('LIMIT_REACHED')))
    || (coverage === 'RETAINED_ONLY' && reasons.length !== 0)
    || (coverage === 'UNAVAILABLE' && steps.length !== 0)) return fail()
  if (coverage !== 'UNAVAILABLE') {
    const expectedReasons: string[] = []
    if (!steps.length) expectedReasons.push('NO_RETAINED_LINKED_EVIDENCE')
    if (steps.some(step => step.finished_at === null)) expectedReasons.push('TERMINAL_OBSERVATION_MISSING')
    if (steps.some(step => step.finished_at !== null && step.started_at === null && step.status !== 'blocked')) expectedReasons.push('START_OBSERVATION_MISSING')
    if (expectedReasons.length && (coverage !== 'INCOMPLETE' || expectedReasons.some(reason => !reasons.some(actual => actual === reason)))) return fail()
  }
  return { schema_version: 1, task_id: identifier(value.task_id), scope: 'RETAINED_AUDIT',
    storage: choice(value.storage, ['PERSISTENT', 'PROCESS_LOCAL']), generated_at: time(value.generated_at),
    coverage, coverage_reasons: reasons, truncated: value.truncated, steps }
}
