import { readExactJson } from './exactJson';

export interface DeviceHardwareInventory {
  revision: 1;
  board_profile: string;
  chip_target: string;
  flash_addressable_bytes: number | null;
  flash_detected_bytes: number | null;
  psram_heap_total_bytes: number;
}

export type OnboardingStepId = 'connection' | 'protocol' | 'capabilities' | 'inventory' | 'status';
export type OnboardingStepState = 'SATISFIED' | 'WAITING' | 'UNSUPPORTED' | 'BLOCKED';
export type OnboardingSoftwareState =
  | 'OFFLINE'
  | 'PROTOCOL_BLOCKED'
  | 'WAITING_STATUS'
  | 'DISCOVERY_INCOMPLETE'
  | 'DISCOVERED';

export interface OnboardingStep {
  id: OnboardingStepId;
  state: OnboardingStepState;
  reason: string;
}

export interface DeviceOnboardingSnapshot {
  schema_version: 1;
  device_id: string;
  snapshot_at: number | null;
  source: 'REAL_DEVICE' | 'SIMULATION' | 'STALE' | 'UNKNOWN';
  source_basis: 'DEVICE_DECLARATION';
  software_state: OnboardingSoftwareState;
  connection: {
    online: boolean;
    generation: number | null;
    control_session_id: string | null;
    lease_status: string;
    protocol_compatibility: string;
  };
  discovery: {
    firmware: string | null;
    protocol_version: string | null;
    build_profile: string | null;
    firmware_commit: string | null;
    build_dirty: boolean | null;
    idf_version: string | null;
    inventory: DeviceHardwareInventory | null;
    capabilities: {
      motion: string[];
      audio: string[];
      display: string[];
      optional: string[];
    };
    freshness: 'CURRENT_CONNECTION' | 'STALE';
  };
  status: {
    freshness: 'CURRENT' | 'STALE' | 'UNKNOWN';
    received_at: number | null;
    age_s: number | null;
    max_age_s: number | null;
  };
  steps: OnboardingStep[];
  acceptance_scope: 'NOT_EVALUATED_BY_DISCOVERY';
  hardware_acceptance: 'HARDWARE_UNVERIFIED';
  grants_control_authority: false;
}

const STEP_IDS: readonly OnboardingStepId[] = [
  'connection',
  'protocol',
  'capabilities',
  'inventory',
  'status',
];
const STEP_STATES: readonly OnboardingStepState[] = [
  'SATISFIED',
  'WAITING',
  'UNSUPPORTED',
  'BLOCKED',
];
const SOFTWARE_STATES: readonly OnboardingSoftwareState[] = [
  'OFFLINE',
  'PROTOCOL_BLOCKED',
  'WAITING_STATUS',
  'DISCOVERY_INCOMPLETE',
  'DISCOVERED',
];

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asNonNegInt(v: unknown, max = Number.MAX_SAFE_INTEGER): number | null {
  if (typeof v === 'bigint') {
    return v >= 0n && v <= BigInt(max) ? Number(v) : null;
  }
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max ? v : null;
}

function asNonNegFloat(v: unknown): number | null {
  if (typeof v === 'bigint') {
    return v >= 0n && v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : null;
  }
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
}

function asNullOrStr(v: unknown, maxLen = 128): string | null {
  if (v === null) return null;
  return typeof v === 'string' && v.length <= maxLen ? v : null;
}

function asStrArray(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > 32) return null;
  if (v.some((item) => typeof item !== 'string' || item.length === 0 || item.length > 64)) {
    return null;
  }
  return v as string[];
}

export function parseHardwareInventory(raw: unknown): DeviceHardwareInventory | null {
  if (!isObj(raw) || asNonNegInt(raw.revision) !== 1) return null;
  if (
    typeof raw.board_profile !== 'string' ||
    !/^[A-Za-z0-9._-]{1,64}$/.test(raw.board_profile) ||
    typeof raw.chip_target !== 'string' ||
    !/^[A-Za-z0-9._-]{1,32}$/.test(raw.chip_target)
  ) {
    return null;
  }
  const psram = asNonNegInt(raw.psram_heap_total_bytes, 4_294_967_295);
  if (psram === null) return null;
  const addr =
    raw.flash_addressable_bytes === null
      ? null
      : asNonNegInt(raw.flash_addressable_bytes, 4_294_967_295);
  const det =
    raw.flash_detected_bytes === null
      ? null
      : asNonNegInt(raw.flash_detected_bytes, 4_294_967_295);
  if (
    (raw.flash_addressable_bytes !== null && (addr === null || addr < 1)) ||
    (raw.flash_detected_bytes !== null && (det === null || det < 1))
  ) {
    return null;
  }
  return {
    revision: 1,
    board_profile: raw.board_profile,
    chip_target: raw.chip_target,
    flash_addressable_bytes: addr,
    flash_detected_bytes: det,
    psram_heap_total_bytes: psram,
  };
}

export async function readDeviceOnboarding(
  response: Response,
  expectedDeviceId: string,
): Promise<DeviceOnboardingSnapshot> {
  const raw = await readExactJson(response, 16_384);
  if (
    !isObj(raw) ||
    asNonNegInt(raw.schema_version) !== 1 ||
    raw.device_id !== expectedDeviceId ||
    (raw.snapshot_at !== null && asNonNegFloat(raw.snapshot_at) === null) ||
    !['REAL_DEVICE', 'SIMULATION', 'STALE', 'UNKNOWN'].includes(String(raw.source)) ||
    raw.source_basis !== 'DEVICE_DECLARATION' ||
    !SOFTWARE_STATES.includes(raw.software_state as OnboardingSoftwareState) ||
    raw.acceptance_scope !== 'NOT_EVALUATED_BY_DISCOVERY' ||
    raw.hardware_acceptance !== 'HARDWARE_UNVERIFIED' ||
    raw.grants_control_authority !== false ||
    !isObj(raw.connection) ||
    typeof raw.connection.online !== 'boolean' ||
    (raw.connection.generation !== null && asNonNegInt(raw.connection.generation) === null) ||
    (raw.connection.control_session_id !== null &&
      typeof raw.connection.control_session_id !== 'string') ||
    typeof raw.connection.lease_status !== 'string' ||
    typeof raw.connection.protocol_compatibility !== 'string' ||
    !isObj(raw.discovery) ||
    !['CURRENT_CONNECTION', 'STALE'].includes(String(raw.discovery.freshness)) ||
    !isObj(raw.discovery.capabilities) ||
    !isObj(raw.status) ||
    !['CURRENT', 'STALE', 'UNKNOWN'].includes(String(raw.status.freshness)) ||
    (raw.status.received_at !== null && asNonNegFloat(raw.status.received_at) === null) ||
    (raw.status.age_s !== null && asNonNegFloat(raw.status.age_s) === null) ||
    (raw.status.max_age_s !== null && asNonNegFloat(raw.status.max_age_s) === null) ||
    !Array.isArray(raw.steps) ||
    raw.steps.length !== 5
  ) {
    throw new Error('Invalid device onboarding snapshot');
  }

  let inventory: DeviceHardwareInventory | null = null;
  if (raw.discovery.inventory !== null) {
    inventory = parseHardwareInventory(raw.discovery.inventory);
    if (!inventory) throw new Error('Invalid hardware inventory in onboarding snapshot');
  }

  const motion = asStrArray(raw.discovery.capabilities.motion);
  const audio = asStrArray(raw.discovery.capabilities.audio);
  const display = asStrArray(raw.discovery.capabilities.display);
  const optional = asStrArray(raw.discovery.capabilities.optional);
  if (!motion || !audio || !display || !optional) {
    throw new Error('Invalid capability groups in onboarding snapshot');
  }

  const steps: OnboardingStep[] = raw.steps.map((s, idx) => {
    if (
      !isObj(s) ||
      s.id !== STEP_IDS[idx] ||
      !STEP_STATES.includes(s.state as OnboardingStepState) ||
      typeof s.reason !== 'string'
    ) {
      throw new Error('Invalid onboarding step list');
    }
    return {
      id: s.id as OnboardingStepId,
      state: s.state as OnboardingStepState,
      reason: s.reason,
    };
  });

  return {
    schema_version: 1,
    device_id: expectedDeviceId,
    snapshot_at: raw.snapshot_at === null ? null : asNonNegFloat(raw.snapshot_at),
    source: raw.source as DeviceOnboardingSnapshot['source'],
    source_basis: 'DEVICE_DECLARATION',
    software_state: raw.software_state as OnboardingSoftwareState,
    connection: {
      online: raw.connection.online,
      generation: raw.connection.generation === null ? null : asNonNegInt(raw.connection.generation),
      control_session_id: asNullOrStr(raw.connection.control_session_id, 64),
      lease_status: raw.connection.lease_status,
      protocol_compatibility: raw.connection.protocol_compatibility,
    },
    discovery: {
      firmware: asNullOrStr(raw.discovery.firmware, 64),
      protocol_version: asNullOrStr(raw.discovery.protocol_version, 32),
      build_profile: asNullOrStr(raw.discovery.build_profile, 32),
      firmware_commit: asNullOrStr(raw.discovery.firmware_commit, 64),
      build_dirty: typeof raw.discovery.build_dirty === 'boolean' ? raw.discovery.build_dirty : null,
      idf_version: asNullOrStr(raw.discovery.idf_version, 64),
      inventory,
      capabilities: { motion, audio, display, optional },
      freshness: raw.discovery.freshness as 'CURRENT_CONNECTION' | 'STALE',
    },
    status: {
      freshness: raw.status.freshness as 'CURRENT' | 'STALE' | 'UNKNOWN',
      received_at: raw.status.received_at === null ? null : asNonNegFloat(raw.status.received_at),
      age_s: raw.status.age_s === null ? null : asNonNegFloat(raw.status.age_s),
      max_age_s: raw.status.max_age_s === null ? null : asNonNegFloat(raw.status.max_age_s),
    },
    steps,
    acceptance_scope: 'NOT_EVALUATED_BY_DISCOVERY',
    hardware_acceptance: 'HARDWARE_UNVERIFIED',
    grants_control_authority: false,
  };
}
