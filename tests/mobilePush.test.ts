import { describe, expect, it } from 'vitest';
import { HttpCoCoClient, InMemoryAuthStore, MockCoCoClient } from '@coco/api-client';
import {
  readMobilePushDigest,
  readMobilePushRegistrationReceipt,
  readMobilePushStatus,
} from '@coco/protocol';
import { SYNTHETIC_CONSOLE_TOKEN, SYNTHETIC_HTTPS_URL } from './fixtures/synthetic';

describe('Mobile push subscription & catch-up digest contracts', () => {
  it('supports registration deduplication, zero raw token echo, revocation, and digest in MockCoCoClient', async () => {
    const mock = new MockCoCoClient();
    const rawPush = 'ExponentPushToken[synthetic_device_push_0001]';

    const first = await mock.registerMobilePush({
      platform: 'ios',
      push_token: rawPush,
      categories: ['approval_pending', 'sentinel_critical'],
      device_label: 'Operator iPhone',
    });
    expect(first.created).toBe(true);
    expect(first.relay_configured).toBe(false);
    expect(first.grants_approval_or_control_authority).toBe(false);
    expect(JSON.stringify(first)).not.toContain(rawPush);

    const second = await mock.registerMobilePush({
      platform: 'ios',
      push_token: rawPush,
      categories: ['workflow_terminal'],
      device_label: 'Operator iPhone Renamed',
    });
    expect(second.created).toBe(false);
    expect(second.registration.registration_id).toBe(first.registration.registration_id);

    const status = await mock.mobilePushStatus();
    expect(status.registrations).toHaveLength(1);
    expect(status.registrations[0].categories).toEqual(['workflow_terminal']);

    const digest = await mock.mobilePushDigest();
    expect(digest.grants_approval_or_control_authority).toBe(false);
    expect(digest.owned_pending_approvals.count).toBeGreaterThanOrEqual(1);
    expect(digest.active_sentinel_critical.count).toBe(1);

    const revoked = await mock.revokeMobilePush(first.registration.registration_id);
    expect(revoked.revoked).toBe(true);
    expect((await mock.mobilePushStatus()).registrations).toHaveLength(0);
  });

  it('rejects responses that echo raw push_token or claim approval/control authority', () => {
    const baseReg = {
      registration_id: 'pushreg-' + 'a'.repeat(32),
      platform: 'android',
      token_fingerprint: 'sha256:' + 'b'.repeat(64),
      categories: ['approval_pending'],
      device_label: null,
      created_at: 100,
      updated_at: 100,
      expires_at: 500,
    };

    expect(() =>
      readMobilePushStatus({
        schema_version: 1,
        relay_configured: false,
        apns_configured: false,
        fcm_configured: false,
        delivery_mode: 'FOREGROUND_DIGEST_ONLY',
        persistence: 'bounded_memory',
        supported_categories: ['approval_pending'],
        grants_approval_or_control_authority: true,
        registrations: [],
      }),
    ).toThrow(/Invalid mobile push status/);

    expect(() =>
      readMobilePushRegistrationReceipt({
        schema_version: 1,
        created: true,
        relay_configured: false,
        apns_configured: false,
        fcm_configured: false,
        delivery_mode: 'FOREGROUND_DIGEST_ONLY',
        persistence: 'bounded_memory',
        supported_categories: ['approval_pending'],
        grants_approval_or_control_authority: false,
        registration: { ...baseReg, push_token: 'leaked-secret-value' },
      }),
    ).toThrow(/Invalid mobile push registration record/);

    expect(() =>
      readMobilePushDigest({
        schema_version: 1,
        generated_at: 100,
        delivery_mode: 'FOREGROUND_DIGEST_ONLY',
        relay_configured: false,
        grants_approval_or_control_authority: true,
        owned_pending_approvals: { count: 0, has_more: false, items: [] },
        active_sentinel_critical: { count: 0, items: [] },
        recent_terminal_workflows: { count: 0, items: [] },
      }),
    ).toThrow(/Invalid mobile push digest/);

    expect(() =>
      readMobilePushDigest({
        schema_version: 1,
        generated_at: 100,
        delivery_mode: 'FOREGROUND_DIGEST_ONLY',
        relay_configured: false,
        grants_approval_or_control_authority: false,
        source_status: { approvals: 'AVAILABLE', sentinel: 'BOGUS', workflows: 'AVAILABLE' },
        owned_pending_approvals: { count: 0, has_more: false, items: [] },
        active_sentinel_critical: { count: 0, items: [] },
        recent_terminal_workflows: { count: 0, items: [] },
      }),
    ).toThrow(/Invalid mobile push digest/);

    const validWithSource = readMobilePushDigest({
      schema_version: 1,
      generated_at: 100,
      delivery_mode: 'FOREGROUND_DIGEST_ONLY',
      relay_configured: false,
      grants_approval_or_control_authority: false,
      source_status: { approvals: 'AVAILABLE', sentinel: 'UNAVAILABLE', workflows: 'UNCONFIGURED' },
      extra_untrusted_field: 'dropped',
      owned_pending_approvals: { count: 0, has_more: false, items: [] },
      active_sentinel_critical: { count: 0, items: [] },
      recent_terminal_workflows: { count: 0, items: [] },
    });
    expect(validWithSource.source_status).toEqual({
      approvals: 'AVAILABLE',
      sentinel: 'UNAVAILABLE',
      workflows: 'UNCONFIGURED',
    });
    expect('extra_untrusted_field' in (validWithSource as unknown as Record<string, unknown>)).toBe(false);
  });

  it('calls /api/notifications/push/* over HttpCoCoClient with Bearer auth', async () => {
    const auth = new InMemoryAuthStore();
    auth.setToken('console', SYNTHETIC_CONSOLE_TOKEN);
    const seenPaths: string[] = [];

    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      seenPaths.push(new URL(url).pathname);
      return new Response(
        JSON.stringify({
          schema_version: 1,
          generated_at: 1764400000,
          delivery_mode: 'FOREGROUND_DIGEST_ONLY',
          relay_configured: false,
          grants_approval_or_control_authority: false,
          owned_pending_approvals: { count: 2, has_more: false, items: [] },
          active_sentinel_critical: { count: 0, items: [] },
          recent_terminal_workflows: { count: 1, items: [] },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const client = new HttpCoCoClient({
      config: { baseUrl: SYNTHETIC_HTTPS_URL },
      auth,
      fetchImpl,
    });
    const digest = await client.mobilePushDigest();
    expect(digest.owned_pending_approvals.count).toBe(2);
    expect(seenPaths).toEqual(['/api/notifications/push/digest']);
  });
});
