export type MobilePushPlatform = 'ios' | 'android';
export type MobilePushCategory =
  | 'approval_pending'
  | 'sentinel_critical'
  | 'workflow_terminal';

export interface MobilePushRegistration {
  registration_id: string;
  platform: MobilePushPlatform;
  token_fingerprint: string;
  categories: MobilePushCategory[];
  device_label: string | null;
  created_at: number;
  updated_at: number;
  expires_at: number;
}

export interface MobilePushStatus {
  schema_version: 1;
  relay_configured: boolean;
  apns_configured: boolean;
  fcm_configured: boolean;
  delivery_mode: 'FOREGROUND_DIGEST_ONLY' | 'HYBRID_PUSH_AND_DIGEST';
  persistence: 'bounded_memory' | 'sqlite';
  supported_categories: MobilePushCategory[];
  grants_approval_or_control_authority: false;
  registrations: MobilePushRegistration[];
}

export interface MobilePushRegistrationInput {
  platform: MobilePushPlatform;
  push_token: string;
  categories?: MobilePushCategory[];
  device_label?: string | null;
  ttl_s?: number;
}

export interface MobilePushRegistrationReceipt {
  schema_version: 1;
  created: boolean;
  relay_configured: boolean;
  apns_configured: boolean;
  fcm_configured: boolean;
  delivery_mode: 'FOREGROUND_DIGEST_ONLY' | 'HYBRID_PUSH_AND_DIGEST';
  persistence: 'bounded_memory' | 'sqlite';
  supported_categories: MobilePushCategory[];
  grants_approval_or_control_authority: false;
  registration: MobilePushRegistration;
}

export interface MobilePushDigest {
  source_status?: Record<'approvals' | 'sentinel' | 'workflows', 'AVAILABLE' | 'UNAVAILABLE' | 'UNCONFIGURED'>;
  schema_version: 1;
  generated_at: number;
  delivery_mode: 'FOREGROUND_DIGEST_ONLY' | 'HYBRID_PUSH_AND_DIGEST';
  relay_configured: boolean;
  grants_approval_or_control_authority: false;
  owned_pending_approvals: {
    count: number;
    has_more: boolean;
    items: Array<{ approval_id: string; tool: string; expires_at: number }>;
  };
  active_sentinel_critical: {
    count: number;
    items: Array<{ device_id: string; event_id: string; rule_id: string; last_seen_at: number }>;
  };
  recent_terminal_workflows: {
    count: number;
    items: Array<{ task_id: string; status: string; updated_at: number }>;
  };
}

const VALID_PLATFORMS: readonly MobilePushPlatform[] = ['ios', 'android'];
const VALID_CATEGORIES: readonly MobilePushCategory[] = [
  'approval_pending',
  'sentinel_critical',
  'workflow_terminal',
];

function isObj(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validPushRegistrationId(value: unknown): value is string {
  return typeof value === 'string' && /^pushreg-[0-9a-f]{32}$/.test(value);
}

function readPushRegistration(value: unknown): MobilePushRegistration {
  if (
    !isObj(value) ||
    !validPushRegistrationId(value.registration_id) ||
    !VALID_PLATFORMS.includes(value.platform as MobilePushPlatform) ||
    typeof value.token_fingerprint !== 'string' ||
    !/^sha256:[0-9a-f]{64}$/.test(value.token_fingerprint) ||
    Object.prototype.hasOwnProperty.call(value, 'push_token') ||
    !Array.isArray(value.categories) ||
    value.categories.length === 0 ||
    value.categories.some((c) => !VALID_CATEGORIES.includes(c as MobilePushCategory)) ||
    (value.device_label !== null && typeof value.device_label !== 'string') ||
    typeof value.created_at !== 'number' ||
    typeof value.updated_at !== 'number' ||
    typeof value.expires_at !== 'number'
  ) {
    throw new Error('Invalid mobile push registration record');
  }
  return {
    registration_id: value.registration_id,
    platform: value.platform as MobilePushPlatform,
    token_fingerprint: value.token_fingerprint,
    categories: value.categories as MobilePushCategory[],
    device_label: value.device_label as string | null,
    created_at: value.created_at,
    updated_at: value.updated_at,
    expires_at: value.expires_at,
  };
}

export function readMobilePushStatus(value: unknown): MobilePushStatus {
  if (
    !isObj(value) ||
    value.schema_version !== 1 ||
    typeof value.relay_configured !== 'boolean' ||
    typeof value.apns_configured !== 'boolean' ||
    typeof value.fcm_configured !== 'boolean' ||
    !['FOREGROUND_DIGEST_ONLY', 'HYBRID_PUSH_AND_DIGEST'].includes(String(value.delivery_mode)) ||
    !['bounded_memory', 'sqlite'].includes(String(value.persistence)) ||
    !Array.isArray(value.supported_categories) ||
    value.grants_approval_or_control_authority !== false ||
    !Array.isArray(value.registrations)
  ) {
    throw new Error('Invalid mobile push status response');
  }
  return {
    schema_version: 1,
    relay_configured: value.relay_configured,
    apns_configured: value.apns_configured,
    fcm_configured: value.fcm_configured,
    delivery_mode: value.delivery_mode as MobilePushStatus['delivery_mode'],
    persistence: value.persistence as MobilePushStatus['persistence'],
    supported_categories: value.supported_categories.filter((c): c is MobilePushCategory =>
      VALID_CATEGORIES.includes(c as MobilePushCategory),
    ),
    grants_approval_or_control_authority: false,
    registrations: value.registrations.map(readPushRegistration),
  };
}

export function readMobilePushRegistrationReceipt(value: unknown): MobilePushRegistrationReceipt {
  if (
    !isObj(value) ||
    value.schema_version !== 1 ||
    typeof value.created !== 'boolean' ||
    typeof value.relay_configured !== 'boolean' ||
    typeof value.apns_configured !== 'boolean' ||
    typeof value.fcm_configured !== 'boolean' ||
    !['FOREGROUND_DIGEST_ONLY', 'HYBRID_PUSH_AND_DIGEST'].includes(String(value.delivery_mode)) ||
    !['bounded_memory', 'sqlite'].includes(String(value.persistence)) ||
    !Array.isArray(value.supported_categories) ||
    value.grants_approval_or_control_authority !== false
  ) {
    throw new Error('Invalid mobile push registration receipt');
  }
  return {
    schema_version: 1,
    created: value.created,
    relay_configured: value.relay_configured,
    apns_configured: value.apns_configured,
    fcm_configured: value.fcm_configured,
    delivery_mode: value.delivery_mode as MobilePushRegistrationReceipt['delivery_mode'],
    persistence: value.persistence as MobilePushRegistrationReceipt['persistence'],
    supported_categories: value.supported_categories.filter((c): c is MobilePushCategory =>
      VALID_CATEGORIES.includes(c as MobilePushCategory),
    ),
    grants_approval_or_control_authority: false,
    registration: readPushRegistration(value.registration),
  };
}

export function readMobilePushDigest(value: unknown): MobilePushDigest {
  if (
    !isObj(value) ||
    value.schema_version !== 1 ||
    typeof value.generated_at !== 'number' ||
    !Number.isFinite(value.generated_at) ||
    !['FOREGROUND_DIGEST_ONLY', 'HYBRID_PUSH_AND_DIGEST'].includes(String(value.delivery_mode)) ||
    typeof value.relay_configured !== 'boolean' ||
    value.grants_approval_or_control_authority !== false ||
    (value.source_status !== undefined && (
      !isObj(value.source_status) ||
      (['approvals', 'sentinel', 'workflows'] as const).some(
        (k) => !['AVAILABLE', 'UNAVAILABLE', 'UNCONFIGURED'].includes(String((value.source_status as Record<string, unknown>)[k])),
      )
    )) ||
    !isObj(value.owned_pending_approvals) ||
    typeof value.owned_pending_approvals.count !== 'number' ||
    typeof value.owned_pending_approvals.has_more !== 'boolean' ||
    !Array.isArray(value.owned_pending_approvals.items) ||
    !isObj(value.active_sentinel_critical) ||
    typeof value.active_sentinel_critical.count !== 'number' ||
    !Array.isArray(value.active_sentinel_critical.items) ||
    !isObj(value.recent_terminal_workflows) ||
    typeof value.recent_terminal_workflows.count !== 'number' ||
    !Array.isArray(value.recent_terminal_workflows.items)
  ) {
    throw new Error('Invalid mobile push digest response');
  }
  const sourceStatus = isObj(value.source_status)
    ? {
        approvals: value.source_status.approvals as 'AVAILABLE' | 'UNAVAILABLE' | 'UNCONFIGURED',
        sentinel: value.source_status.sentinel as 'AVAILABLE' | 'UNAVAILABLE' | 'UNCONFIGURED',
        workflows: value.source_status.workflows as 'AVAILABLE' | 'UNAVAILABLE' | 'UNCONFIGURED',
      }
    : undefined;
  return {
    ...(sourceStatus ? { source_status: sourceStatus } : {}),
    schema_version: 1,
    generated_at: value.generated_at,
    delivery_mode: value.delivery_mode as MobilePushDigest['delivery_mode'],
    relay_configured: value.relay_configured,
    grants_approval_or_control_authority: false,
    owned_pending_approvals: {
      count: value.owned_pending_approvals.count,
      has_more: value.owned_pending_approvals.has_more,
      items: value.owned_pending_approvals.items as MobilePushDigest['owned_pending_approvals']['items'],
    },
    active_sentinel_critical: {
      count: value.active_sentinel_critical.count,
      items: value.active_sentinel_critical.items as MobilePushDigest['active_sentinel_critical']['items'],
    },
    recent_terminal_workflows: {
      count: value.recent_terminal_workflows.count,
      items: value.recent_terminal_workflows.items as MobilePushDigest['recent_terminal_workflows']['items'],
    },
  };
}
