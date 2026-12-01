import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  PHASE1_UNIMPLEMENTED_CAPABILITIES,
  operatorErrorMessage,
} from '@coco/api-client';
import type {
  LanguageSettings,
  MobilePushCategory,
  MobilePushDigest,
  MobilePushStatus,
  OperatorIdentityInfo,
  PersonalityPreferences,
  PersonalitySnapshot,
  VoiceRuntimeStatus,
} from '@coco/protocol';
import { StatusBadge } from '../components/StatusBadge';
import { useCoCo } from '../context/CoCoContext';
import { colors, MIN_TOUCH_TARGET, radii, spacing } from '../theme/tokens';

export function SettingsScreen() {
  const {
    mode,
    setMode,
    backendUrl,
    setBackendUrl,
    allowInsecureLocalHttp,
    setAllowInsecureLocalHttp,
    configError,
    authStore,
    authRevision,
    setRoleToken,
    clearAllTokens,
    client,
    health,
    healthError,
    checkingHealth,
    refreshHealth,
    socketStatus,
    clearTokensOnBackground,
    setClearTokensOnBackground,
    isForeground,
  } = useCoCo();

  const [urlDraft, setUrlDraft] = useState(backendUrl);
  const [consoleTokenDraft, setConsoleTokenDraft] = useState('');
  const [approverTokenDraft, setApproverTokenDraft] = useState('');
  const [auditTokenDraft, setAuditTokenDraft] = useState('');
  const [langSettings, setLangSettings] = useState<LanguageSettings | null>(null);
  const [voiceRuntime, setVoiceRuntime] = useState<VoiceRuntimeStatus | null>(null);
  const [operatorIdentity, setOperatorIdentity] = useState<OperatorIdentityInfo | null>(null);
  const [pushStatus, setPushStatus] = useState<MobilePushStatus | null>(null);
  const [pushDigest, setPushDigest] = useState<MobilePushDigest | null>(null);
  const [pushTokenDraft, setPushTokenDraft] = useState('');
  const [pushLabelDraft, setPushLabelDraft] = useState('');
  const [pushCats, setPushCats] = useState<MobilePushCategory[]>([
    'approval_pending',
    'sentinel_critical',
    'workflow_terminal',
  ]);
  const [pushBusy, setPushBusy] = useState(false);
  const [personaOpen, setPersonaOpen] = useState(false);
  const [personaBusy, setPersonaBusy] = useState(false);
  const [personaSnap, setPersonaSnap] = useState<PersonalitySnapshot | null>(null);
  const [personaDraft, setPersonaDraft] = useState<PersonalityPreferences>({
    name: 'CoCo',
    description: '友好、自然，依据真实状态回答。',
    style: 'friendly',
    language: 'auto',
    voice_profile: null,
    expression: 'restrained',
    verbosity: 'brief',
  });
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  const loadRuntimeMetadata = useCallback(async () => {
    if (!client) {
      setLangSettings(null);
      setVoiceRuntime(null);
      setOperatorIdentity(null);
      setPushStatus(null);
      setPushDigest(null);
      return;
    }
    const canConsole = mode === 'mock' || authStore.hasToken('console');
    try {
      const [lang, voice, ident, pStatus, pDigest] = await Promise.all([
        client.getLanguage(),
        client.getVoiceRuntime(),
        canConsole ? client.operatorIdentity().catch(() => null) : Promise.resolve(null),
        canConsole ? client.mobilePushStatus().catch(() => null) : Promise.resolve(null),
        canConsole ? client.mobilePushDigest().catch(() => null) : Promise.resolve(null),
      ]);
      setLangSettings(lang);
      setVoiceRuntime(voice);
      setOperatorIdentity(ident);
      setPushStatus(pStatus);
      setPushDigest(pDigest);
      setStatusError(null);
    } catch (err) {
      setStatusError(operatorErrorMessage(err, 'Could not load language/voice metadata.'));
    }
  }, [client, mode, authStore]);

  useEffect(() => {
    setOperatorIdentity(null);
    setPushStatus(null);
    setPushDigest(null);
    setPushTokenDraft('');
    setPersonaOpen(false);
    setPersonaSnap(null);
    void loadRuntimeMetadata();
  }, [loadRuntimeMetadata, authRevision]);

  const loadPersona = useCallback(async () => {
    if (!client) return;
    if (mode === 'live' && !authStore.hasToken('console')) {
      setStatusError('Console in-memory token is required to read persona preferences.');
      return;
    }
    setPersonaBusy(true);
    try {
      const snap = await client.personality();
      setPersonaSnap(snap);
      setPersonaDraft(snap.preferences);
      setStatusError(null);
    } catch (err) {
      setStatusError(operatorErrorMessage(err, 'Could not load persona preferences.'));
    } finally {
      setPersonaBusy(false);
    }
  }, [client, mode, authStore]);

  const handleSavePersona = async () => {
    if (!client || personaBusy) return;
    setPersonaBusy(true);
    setStatusError(null);
    try {
      const saved = await client.savePersonality({
        ...personaDraft,
        name: personaDraft.name.trim(),
        description: personaDraft.description.trim(),
      });
      setPersonaSnap(saved);
      setPersonaDraft(saved.preferences);
      setStatusNotice(
        `Saved scoped persona "${saved.preferences.name}" (${saved.preferences.style}, ${saved.preferences.verbosity}). Data-only preference; never grants control authority.`,
      );
    } catch (err) {
      setStatusError(operatorErrorMessage(err, 'Could not save persona preferences.'));
    } finally {
      setPersonaBusy(false);
    }
  };

  // Refresh redacted catch-up digest automatically when app resumes foreground with active Console access
  useEffect(() => {
    if (!isForeground || !client) return;
    if (mode !== 'mock' && !authStore.hasToken('console')) return;
    void client
      .mobilePushDigest()
      .then((d) => setPushDigest(d))
      .catch(() => {});
  }, [isForeground, client, mode, authStore, authRevision]);

  const togglePushCategory = (cat: MobilePushCategory) => {
    setPushCats((prev) => {
      if (prev.includes(cat)) {
        return prev.length > 1 ? prev.filter((c) => c !== cat) : prev;
      }
      return [...prev, cat];
    });
  };

  const handleRegisterPush = async () => {
    if (!client || pushBusy || !pushTokenDraft.trim()) return;
    setPushBusy(true);
    setStatusError(null);
    try {
      const platform = Platform.OS === 'ios' ? 'ios' : 'android';
      const tokenValue = pushTokenDraft.trim();
      setPushTokenDraft('');
      const receipt = await client.registerMobilePush({
        platform,
        push_token: tokenValue,
        categories: pushCats,
        device_label: pushLabelDraft.trim() || null,
      });
      const updatedStatus = await client.mobilePushStatus();
      setPushStatus(updatedStatus);
      setStatusNotice(
        `${receipt.created ? 'Registered' : 'Updated'} push subscription ${receipt.registration.registration_id} (${receipt.registration.token_fingerprint.slice(0, 18)}…). Raw push token wiped from input.`,
      );
    } catch (err) {
      setStatusError(operatorErrorMessage(err, 'Could not register mobile push subscription.'));
    } finally {
      setPushBusy(false);
    }
  };

  const handleRevokePush = async (registrationId: string) => {
    if (!client || pushBusy) return;
    setPushBusy(true);
    setStatusError(null);
    try {
      await client.revokeMobilePush(registrationId);
      const updatedStatus = await client.mobilePushStatus();
      setPushStatus(updatedStatus);
      setStatusNotice(`Revoked push subscription ${registrationId}.`);
    } catch (err) {
      setStatusError(operatorErrorMessage(err, 'Could not revoke push subscription.'));
    } finally {
      setPushBusy(false);
    }
  };

  const handleApplyUrl = () => {
    setBackendUrl(urlDraft.trim());
    setStatusNotice('Updated backend URL. Checking /health...');
  };

  const handleApplyTokens = () => {
    if (consoleTokenDraft.trim()) {
      setRoleToken('console', consoleTokenDraft.trim());
      setConsoleTokenDraft('');
    }
    if (approverTokenDraft.trim()) {
      setRoleToken('approver', approverTokenDraft.trim());
      setApproverTokenDraft('');
    }
    if (auditTokenDraft.trim()) {
      setRoleToken('audit', auditTokenDraft.trim());
      setAuditTokenDraft('');
    }
    setStatusNotice('Updated in-memory role tokens (RAM only; never persisted).');
  };

  const handleChangeLanguage = async (language: string) => {
    if (!client) return;
    try {
      const updated = await client.setLanguage(language);
      setLangSettings(updated);
      setStatusNotice(`Global language set to ${updated.language} (${updated.status ?? 'ok'}).`);
      setStatusError(null);
    } catch (err) {
      setStatusError(operatorErrorMessage(err, 'Could not update backend language.'));
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Mode Selection */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Connection Mode</Text>
        <View style={styles.rowBetween}>
          <View style={styles.flexOne}>
            <Text style={styles.label}>Mock Mode (Synthetic Data)</Text>
            <Text style={styles.mutedText}>
              Develop & preview UI with zero hardware or private backend.
            </Text>
          </View>
          <Switch
            value={mode === 'mock'}
            onValueChange={(useMock) => setMode(useMock ? 'mock' : 'live')}
          />
        </View>
      </View>

      {/* Backend HTTPS/WSS Configuration */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>CoCo Backend Endpoint (HTTPS / WSS)</Text>
        <Text style={styles.mutedText}>
          No server URLs or secrets are hardcoded. Enter your private CoCo OS HTTPS URL when using
          Live Mode.
        </Text>
        <TextInput
          style={styles.input}
          value={urlDraft}
          onChangeText={setUrlDraft}
          placeholder="https://coco.example.invalid"
          placeholderTextColor={colors.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
        />
        <View style={styles.rowBetween}>
          <Text style={styles.mutedText}>Allow localhost HTTP (dev only)</Text>
          <Switch
            value={allowInsecureLocalHttp}
            onValueChange={setAllowInsecureLocalHttp}
          />
        </View>
        {mode === 'live' && configError ? (
          <Text style={styles.errorText}>{configError}</Text>
        ) : null}
        <View style={styles.row}>
          <Pressable style={styles.btnPrimary} onPress={handleApplyUrl}>
            <Text style={styles.btnPrimaryText}>Save URL</Text>
          </Pressable>
          <Pressable style={styles.btn} onPress={() => void refreshHealth()}>
            <Text style={styles.btnText}>Test /health</Text>
          </Pressable>
        </View>
        <View style={styles.row}>
          {checkingHealth ? <ActivityIndicator size="small" color={colors.accent} /> : null}
          <StatusBadge
            label={health ? `HEALTH: ${health.status}` : 'HEALTH: UNKNOWN'}
            tone={health ? 'success' : 'warning'}
          />
          <StatusBadge label={`WS: ${socketStatus}`} tone="neutral" />
        </View>
        {healthError ? <Text style={styles.errorText}>{healthError}</Text> : null}
      </View>

      {/* In-Memory Role Tokens */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>In-Memory Role Tokens</Text>
        <Text style={styles.mutedText}>
          Tokens are kept strictly in RAM and cleared when the app closes. AI provider keys never
          enter the mobile client.
        </Text>
        <View style={styles.row}>
          <StatusBadge
            label={`Console: ${authStore.hasToken('console') ? 'SET' : 'UNSET'}`}
            tone={authStore.hasToken('console') ? 'success' : 'warning'}
          />
          <StatusBadge
            label={`Approver: ${authStore.hasToken('approver') ? 'SET' : 'UNSET'}`}
            tone={authStore.hasToken('approver') ? 'success' : 'neutral'}
          />
          <StatusBadge
            label={`Audit: ${authStore.hasToken('audit') ? 'SET' : 'UNSET'}`}
            tone={authStore.hasToken('audit') ? 'success' : 'neutral'}
          />
        </View>
        <TextInput
          style={styles.input}
          value={consoleTokenDraft}
          onChangeText={setConsoleTokenDraft}
          placeholder="Console Bearer Token (in-memory only)"
          placeholderTextColor={colors.textMuted}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
        />
        <TextInput
          style={styles.input}
          value={approverTokenDraft}
          onChangeText={setApproverTokenDraft}
          placeholder="Approver Bearer Token (optional, separate role)"
          placeholderTextColor={colors.textMuted}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
        />
        <TextInput
          style={styles.input}
          value={auditTokenDraft}
          onChangeText={setAuditTokenDraft}
          placeholder="Audit Bearer Token (optional, read-only audit role)"
          placeholderTextColor={colors.textMuted}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
        />
        <View style={styles.rowBetween}>
          <View style={styles.flexOne}>
            <Text style={styles.label}>Auto-Lock RAM Tokens on Background</Text>
            <Text style={styles.mutedText}>
              Wipe all volatile bearer tokens immediately when the app enters background.
            </Text>
          </View>
          <Switch
            value={clearTokensOnBackground}
            onValueChange={setClearTokensOnBackground}
          />
        </View>
        <View style={styles.row}>
          <Pressable style={styles.btnPrimary} onPress={handleApplyTokens}>
            <Text style={styles.btnPrimaryText}>Apply to RAM</Text>
          </Pressable>
          <Pressable
            style={styles.btnDangerOutline}
            onPress={() => {
              clearAllTokens();
              setStatusNotice('Cleared all in-memory tokens.');
            }}
          >
            <Text style={styles.btnDangerOutlineText}>Clear All</Text>
          </Pressable>
        </View>
      </View>

      {statusNotice ? (
        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>{statusNotice}</Text>
        </View>
      ) : null}
      {statusError ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{statusError}</Text>
        </View>
      ) : null}

      {/* Verified Operator Identity & Credential Window */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Verified Account &amp; Credential Window</Text>
        {operatorIdentity ? (
          <>
            <View style={styles.row}>
              <StatusBadge label={`MODE: ${operatorIdentity.mode.toUpperCase()}`} tone="accent" />
              <StatusBadge
                label={`VOICE MEM: ${operatorIdentity.voice_memory_scope.toUpperCase()}`}
                tone="neutral"
              />
            </View>
            <Text style={styles.mutedText}>Owner Key: {operatorIdentity.owner_key}</Text>
            <Text style={styles.mutedText}>
              Credential Fingerprint: {operatorIdentity.credential_fingerprint}
            </Text>
            <Text style={styles.mutedText}>
              Expires:{' '}
              {operatorIdentity.credential_expires_at !== null
                ? new Date(operatorIdentity.credential_expires_at * 1000).toISOString()
                : 'unbounded / unknown'}
            </Text>
          </>
        ) : (
          <Text style={styles.mutedText}>
            Provide a valid Console in-memory token to verify account scope and credential expiry.
          </Text>
        )}
      </View>

      {/* Global Language & Read-Only Voice Runtime Status */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Language & Voice Runtime (Read-Only)</Text>
        {langSettings ? (
          <>
            <Text style={styles.mutedText}>
              Current global language: {langSettings.language} (gen {langSettings.generation ?? 0})
            </Text>
            <View style={styles.row}>
              {langSettings.supported_languages.map((lang) => (
                <Pressable
                  key={lang}
                  style={lang === langSettings.language ? styles.btnPrimary : styles.btn}
                  onPress={() => void handleChangeLanguage(lang)}
                >
                  <Text
                    style={lang === langSettings.language ? styles.btnPrimaryText : styles.btnText}
                  >
                    {lang}
                  </Text>
                </Pressable>
              ))}
            </View>
          </>
        ) : (
          <Text style={styles.mutedText}>Language settings not loaded yet.</Text>
        )}
        {voiceRuntime ? (
          <Text style={styles.mutedText}>
            Backend TTS: {voiceRuntime.tts_provider_type} · ASR: {voiceRuntime.asr_provider_type} ·
            synth_enabled={String(Boolean(voiceRuntime.synth_enabled))}
          </Text>
        ) : null}
      </View>

      {/* Scoped Persona Preferences (Opt-In Editor) */}
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>Persona Preferences (Scoped Memory)</Text>
          <Pressable
            style={styles.btn}
            onPress={() => {
              const next = !personaOpen;
              setPersonaOpen(next);
              if (next) void loadPersona();
            }}
          >
            <Text style={styles.btnText}>{personaOpen ? 'Close' : 'Configure'}</Text>
          </Pressable>
        </View>
        <Text style={styles.mutedText}>
          Owner-scoped profile preferences injected strictly as escaped DATA context. Never mutates
          voice runtime settings or authorizes device motion (grants_control_authority=false).
        </Text>
        {personaOpen ? (
          <>
            {personaBusy ? <ActivityIndicator size="small" color={colors.accent} /> : null}
            {personaSnap ? (
              <View style={styles.row}>
                <StatusBadge
                  label={`STATE: ${personaSnap.state}`}
                  tone={personaSnap.state === 'SAVED' ? 'success' : 'neutral'}
                />
                {personaSnap.memory_id ? (
                  <StatusBadge label={`MEM: ${personaSnap.memory_id}`} tone="neutral" />
                ) : null}
              </View>
            ) : null}
            <TextInput
              style={styles.input}
              value={personaDraft.name}
              onChangeText={(name) => setPersonaDraft((prev) => ({ ...prev, name }))}
              placeholder="Companion name (1..24 chars)"
              placeholderTextColor={colors.textMuted}
              maxLength={24}
            />
            <TextInput
              style={styles.input}
              value={personaDraft.description}
              onChangeText={(description) => setPersonaDraft((prev) => ({ ...prev, description }))}
              placeholder="Persona description (max 40 chars)"
              placeholderTextColor={colors.textMuted}
              maxLength={40}
            />
            <Text style={styles.label}>Style</Text>
            <View style={styles.row}>
              {(['friendly', 'concise', 'formal'] as const).map((style) => (
                <Pressable
                  key={style}
                  style={personaDraft.style === style ? styles.btnPrimary : styles.btn}
                  onPress={() => setPersonaDraft((prev) => ({ ...prev, style }))}
                >
                  <Text
                    style={personaDraft.style === style ? styles.btnPrimaryText : styles.btnText}
                  >
                    {style}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.label}>Verbosity &amp; Expression</Text>
            <View style={styles.row}>
              {(['brief', 'balanced', 'detailed'] as const).map((verbosity) => (
                <Pressable
                  key={verbosity}
                  style={personaDraft.verbosity === verbosity ? styles.btnPrimary : styles.btn}
                  onPress={() => setPersonaDraft((prev) => ({ ...prev, verbosity }))}
                >
                  <Text
                    style={
                      personaDraft.verbosity === verbosity ? styles.btnPrimaryText : styles.btnText
                    }
                  >
                    {verbosity}
                  </Text>
                </Pressable>
              ))}
              {(['restrained', 'expressive'] as const).map((expression) => (
                <Pressable
                  key={expression}
                  style={personaDraft.expression === expression ? styles.btnPrimary : styles.btn}
                  onPress={() => setPersonaDraft((prev) => ({ ...prev, expression }))}
                >
                  <Text
                    style={
                      personaDraft.expression === expression ? styles.btnPrimaryText : styles.btnText
                    }
                  >
                    {expression}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.label}>Preferred Response Language</Text>
            <View style={styles.row}>
              {(['auto', 'zh-CN', 'en-US'] as const).map((language) => (
                <Pressable
                  key={language}
                  style={personaDraft.language === language ? styles.btnPrimary : styles.btn}
                  onPress={() => setPersonaDraft((prev) => ({ ...prev, language }))}
                >
                  <Text
                    style={
                      personaDraft.language === language ? styles.btnPrimaryText : styles.btnText
                    }
                  >
                    {language}
                  </Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.row}>
              <Pressable
                style={styles.btnPrimary}
                disabled={personaBusy || !personaDraft.name.trim()}
                onPress={() => void handleSavePersona()}
              >
                <Text style={styles.btnPrimaryText}>Save Persona</Text>
              </Pressable>
              <Pressable
                style={styles.btn}
                disabled={personaBusy}
                onPress={() => void loadPersona()}
              >
                <Text style={styles.btnText}>Reload</Text>
              </Pressable>
            </View>
          </>
        ) : null}
      </View>

      {/* Mobile Push Subscriptions & Foreground Catch-Up Digest */}
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>Alert Subscriptions &amp; Catch-Up Digest</Text>
          {pushStatus ? (
            <StatusBadge
              label={
                pushStatus.relay_configured
                  ? 'RELAY READY'
                  : 'DIGEST ONLY (NO APNS/FCM RELAY)'
              }
              tone={pushStatus.relay_configured ? 'success' : 'warning'}
            />
          ) : null}
        </View>
        <Text style={styles.mutedText}>
          Owner-scoped opt-in subscriptions hash your device push token with SHA-256 on receipt and
          never echo it back. Alerts &amp; digests are strictly informational and never grant
          approval or control authority.
        </Text>

        {pushDigest ? (
          <View style={styles.todoRow}>
            <Text style={styles.label}>
              Foreground Catch-Up Digest: {pushDigest.owned_pending_approvals.count} pending
              approval(s) · {pushDigest.active_sentinel_critical.count} critical Sentinel alert(s) ·{' '}
              {pushDigest.recent_terminal_workflows.count} finished workflow(s)
            </Text>
          </View>
        ) : null}

        {mode === 'mock' || authStore.hasToken('console') ? (
          <>
            <View style={styles.row}>
              {(
                [
                  ['approval_pending', 'Approvals'],
                  ['sentinel_critical', 'Critical Sentinel'],
                  ['workflow_terminal', 'Workflow Done'],
                ] as const
              ).map(([cat, label]) => (
                <Pressable
                  key={cat}
                  style={pushCats.includes(cat) ? styles.btnPrimary : styles.btn}
                  onPress={() => togglePushCategory(cat)}
                >
                  <Text style={pushCats.includes(cat) ? styles.btnPrimaryText : styles.btnText}>
                    {label}
                  </Text>
                </Pressable>
              ))}
            </View>
            <TextInput
              style={styles.input}
              value={pushLabelDraft}
              onChangeText={setPushLabelDraft}
              placeholder="Device label (optional, max 64 chars)"
              placeholderTextColor={colors.textMuted}
              maxLength={64}
            />
            <TextInput
              style={styles.input}
              value={pushTokenDraft}
              onChangeText={setPushTokenDraft}
              placeholder="Opt-in APNs/FCM token (16..512 chars, hashed immediately)"
              placeholderTextColor={colors.textMuted}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
            />
            <View style={styles.row}>
              <Pressable
                style={[styles.btnPrimary, (!pushTokenDraft.trim() || pushBusy) && styles.btn]}
                disabled={!pushTokenDraft.trim() || pushBusy}
                onPress={() => void handleRegisterPush()}
              >
                <Text
                  style={
                    !pushTokenDraft.trim() || pushBusy ? styles.btnText : styles.btnPrimaryText
                  }
                >
                  {pushBusy ? 'Saving...' : 'Register Subscription'}
                </Text>
              </Pressable>
              <Pressable
                style={styles.btn}
                disabled={pushBusy}
                onPress={() => void loadRuntimeMetadata()}
              >
                <Text style={styles.btnText}>Refresh Digest</Text>
              </Pressable>
            </View>
            {(pushStatus?.registrations ?? []).map((reg) => (
              <View key={reg.registration_id} style={styles.todoRow}>
                <View style={styles.rowBetween}>
                  <Text style={styles.label}>
                    [{reg.platform.toUpperCase()}] {reg.device_label ?? reg.registration_id.slice(0, 16)}
                  </Text>
                  <Pressable
                    style={styles.btnDangerOutline}
                    disabled={pushBusy}
                    onPress={() => void handleRevokePush(reg.registration_id)}
                  >
                    <Text style={styles.btnDangerOutlineText}>Revoke</Text>
                  </Pressable>
                </View>
                <Text style={styles.mutedText}>
                  {reg.token_fingerprint.slice(0, 24)}… · {reg.categories.join(', ')}
                </Text>
              </View>
            ))}
          </>
        ) : (
          <Text style={styles.mutedText}>
            Set a Console in-memory token to manage alert subscriptions or view catch-up digests.
          </Text>
        )}
      </View>

      {/* Honest Phase-2 TODO Capabilities */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Roadmap / Unimplemented (TODO)</Text>
        {PHASE1_UNIMPLEMENTED_CAPABILITIES.map((item) => (
          <View key={item.capability} style={styles.todoRow}>
            <StatusBadge label="TODO · NOT IMPLEMENTED" tone="warning" />
            <Text style={styles.label}>{item.capability}</Text>
            <Text style={styles.mutedText}>{item.todo}</Text>
          </View>
        ))}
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
  flexOne: { flex: 1, paddingRight: spacing.sm },
  row: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap', alignItems: 'center' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  input: {
    minHeight: MIN_TOUCH_TARGET,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    fontSize: 14,
    color: colors.textPrimary,
  },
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
  errorBox: { backgroundColor: colors.dangerSoft, padding: spacing.md, borderRadius: radii.sm },
  errorText: { color: colors.dangerDark, fontSize: 12, fontWeight: '600' },
  noticeBox: { backgroundColor: colors.accentSoft, padding: spacing.md, borderRadius: radii.sm },
  noticeText: { color: colors.accentDark, fontSize: 12, fontWeight: '600' },
  todoRow: {
    paddingTop: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
    gap: 4,
  },
});
