import { describe, expect, it, vi } from 'vitest';
import {
  HttpCoCoClient,
  InMemoryAuthStore,
  MockCoCoClient,
} from '@coco/api-client';
import {
  SYNTHETIC_APPROVER_TOKEN,
  SYNTHETIC_AUDIT_TOKEN,
  SYNTHETIC_CONSOLE_TOKEN,
  SYNTHETIC_HTTPS_URL,
} from './fixtures/synthetic';

describe('Wave-3 CoCo App Security Posture, 3-Role Isolation, Approvals & Auto-Lock', () => {
  it('enforces background auto-lock only on genuine background transition when enabled', () => {
    const auth = new InMemoryAuthStore();
    auth.setToken('console', SYNTHETIC_CONSOLE_TOKEN);
    auth.setToken('approver', SYNTHETIC_APPROVER_TOKEN);
    auth.setToken('audit', SYNTHETIC_AUDIT_TOKEN);
    const revBefore = auth.getRevision();

    // Transient iOS 'inactive' overlay does not wipe RAM tokens
    expect(auth.handleAppStateChange('inactive', true)).toBe(false);
    expect(auth.hasToken('console')).toBe(true);
    expect(auth.getRevision()).toBe(revBefore);

    // Disabled policy preserves tokens on 'background'
    expect(auth.handleAppStateChange('background', false)).toBe(false);
    expect(auth.hasToken('audit')).toBe(true);

    // Enabled policy wipes all 3 roles immediately on 'background' and bumps revision
    expect(auth.handleAppStateChange('background', true)).toBe(true);
    expect(auth.hasToken('console')).toBe(false);
    expect(auth.hasToken('approver')).toBe(false);
    expect(auth.hasToken('audit')).toBe(false);
    expect(auth.getRevision()).toBeGreaterThan(revBefore);
  });

  it('supports MockCoCoClient approvals, security posture, and hash-chained governance log', async () => {
    const mock = new MockCoCoClient();

    const posture = await mock.securityPosture();
    expect(posture.overall_posture).toBe('HARDENED');
    expect(posture.ota_governance.auto_flash_enabled).toBe(false);

    const backupCov = await mock.operationsBackupCoverage();
    expect(backupCov.verdict).toBe('COMPLETE');
    expect(backupCov.covered_count).toBe(backupCov.configured_count);

    const logBefore = await mock.securityGovernanceLog(10);
    expect(logBefore.chain_valid).toBe(true);
    const initialCount = logBefore.retained_count;

    await mock.rotateDeviceCredential('mock-coco-01');
    const logAfter = await mock.securityGovernanceLog(10);
    expect(logAfter.retained_count).toBe(initialCount + 1);
    const last = logAfter.events[logAfter.events.length - 1];
    expect(last.action).toBe('device_credential.rotate');
    expect(last.prev_hash).toBe(logBefore.events[logBefore.events.length - 1].entry_hash);

    const tools = await mock.toolAudit();
    expect(tools.length).toBeGreaterThanOrEqual(1);
    const apprAudit = await mock.approvalAudit();
    expect(apprAudit.length).toBeGreaterThanOrEqual(1);
  });

  it('enforces strict 3-role bearer isolation across console, approver, and audit HTTP routes', async () => {
    const auth = new InMemoryAuthStore();
    auth.setToken('console', SYNTHETIC_CONSOLE_TOKEN);

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const authHeader = new Headers(init?.headers).get('Authorization');

      if (url.endsWith('/api/operations/security-posture')) {
        expect(authHeader).toBe(`Bearer ${SYNTHETIC_CONSOLE_TOKEN}`);
        return new Response(
          JSON.stringify({
            schema_version: 1,
            generated_at: 1700000000,
            overall_posture: 'HARDENED',
            operator_auth: {
              mode: 'managed_identities',
              all_roles_configured: true,
              invalid_roles: [],
            },
            device_trust: {
              credential_mode: 'per_device',
              mtls_required: true,
              pki_enrolled_required: true,
              pki_ready: true,
            },
            ota_governance: {
              catalog_configured: true,
              trusted_signing_keys_configured: true,
              auto_flash_enabled: false,
            },
            runtime_protections: {
              single_process_control_owner_safe: true,
              file_sandbox_enforced: true,
              ssrf_guard_enforced: true,
              http_security_headers_enabled: true,
              governance_mutation_rate_limit_per_min: 30,
              receipt_mutation_rate_limit_per_min: 60,
            },
            audit_and_persistence: {
              audit_mode: 'sqlite',
              governance_chain_mode: 'sqlite',
              governance_chain_valid: true,
              approval_persistence: 'sqlite',
              task_journal_persistence: 'sqlite',
              timeline_ack_persistence: 'sqlite',
            },
            warnings: [],
          }),
          { status: 200 },
        );
      }

      if (url.includes('/api/tools/security-log')) {
        expect(authHeader).toBe(`Bearer ${SYNTHETIC_AUDIT_TOKEN}`);
        expect(init?.credentials).toBe('omit');
        return new Response(
          JSON.stringify({
            schema_version: 1,
            persistence: 'sqlite',
            chain_valid: true,
            retained_count: 1,
            events: [
              {
                seq: 1,
                occurred_at: 1700000001,
                action: 'ota.channel_promote',
                outcome: 'succeeded',
                actor_role: 'approver',
                actor_subject: 'sub_appr01',
                actor_fingerprint: 'sha256:0000synthetic',
                target_id: 'stable:default',
                details: { package_id: 'pkg-01' },
                prev_hash: '0'.repeat(64),
                entry_hash: 'f'.repeat(64),
              },
            ],
          }),
          { status: 200 },
        );
      }

      return new Response(JSON.stringify([]), { status: 200 });
    });

    const client = new HttpCoCoClient({
      config: { baseUrl: SYNTHETIC_HTTPS_URL },
      auth,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    // Console token alone CANNOT call approver or audit routes
    await expect(client.approvals()).rejects.toThrow(/approver access token is not set/);
    await expect(client.securityGovernanceLog(20)).rejects.toThrow(/audit access token is not set/);
    await expect(client.toolAudit()).rejects.toThrow(/audit access token is not set/);

    // Console token CAN read non-secret security posture
    const posture = await client.securityPosture();
    expect(posture.overall_posture).toBe('HARDENED');

    // Setting independent audit token unlocks governance hash-chain log & tool audit
    auth.setToken('audit', SYNTHETIC_AUDIT_TOKEN);
    const gov = await client.securityGovernanceLog(20);
    expect(gov.chain_valid).toBe(true);
    expect(gov.events[0].action).toBe('ota.channel_promote');
  });
});
