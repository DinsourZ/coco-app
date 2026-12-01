import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { operatorErrorMessage } from '@coco/api-client';
import {
  CHAT_PURPOSES,
  ChatStreamError,
  generateChatRequestId,
  routingReasonLabel,
  validWorkflowTaskId,
  type AiTurnUsage,
  type AiProfileSummary,
  type ChatHistoryContextStatus,
  type ChatPurpose,
  type CompanionMemoryItem,
  type MemoryCategory,
  type ModelPurposeKey,
  type ModelRuntimeLimits,
  type SavedConversation,
  type ToolCallRecord,
} from '@coco/protocol';
import { ToolCallCard } from '../components/ToolCallCard';
import { TaskToolTrace } from '../components/TaskToolTrace';
import { ReplySpeechButton } from '../components/ReplySpeechButton';
import { AiUsageReadout } from '../components/AiUsageReadout';
import { NativeVoiceInput } from '../components/NativeVoiceInput';
import { VoiceCallPanel } from '../components/VoiceCallPanel';
import { stopReplySpeech } from '../audio/replySpeech';
import { useCoCo } from '../context/CoCoContext';
import { colors, MIN_TOUCH_TARGET, radii, spacing } from '../theme/tokens';

interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  taskId?: string;
  toolCalls?: ToolCallRecord[];
  backend?: string;
  modelCalls?: { used: number; limit: number } | null;
  aiUsage?: AiTurnUsage | null;
  profileId?: string | null;
  routingReason?: string | null;
}

export function ChatScreen() {
  const { client, mode, authStore, authRevision, selectedDeviceId } = useCoCo();

  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyEnabled, setHistoryEnabled] = useState<boolean | null>(null);
  const [conversations, setConversations] = useState<SavedConversation[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [transcriptMeta, setTranscriptMeta] = useState<{
    format?: 1 | 2;
    contextStatus?: ChatHistoryContextStatus;
  } | null>(null);

  const [profiles, setProfiles] = useState<AiProfileSummary[]>([]);
  const [purposeProfiles, setPurposeProfiles] = useState<Partial<Record<ModelPurposeKey, string>>>({});
  const [runtimeLimits, setRuntimeLimits] = useState<ModelRuntimeLimits | null>(null);
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null);
  const [selectedPurpose, setSelectedPurpose] = useState<ChatPurpose | null>(null);
  const [maxModelCalls, setMaxModelCalls] = useState<number>(5);
  const [streamingText, setStreamingText] = useState('');
  const [streamPhase, setStreamPhase] = useState<string | null>(null);

  const [memoryOpen, setMemoryOpen] = useState(false);
  const [memoryEnabled, setMemoryEnabled] = useState<boolean | null>(null);
  const [memories, setMemories] = useState<CompanionMemoryItem[]>([]);
  const [memKey, setMemKey] = useState('');
  const [memCategory, setMemCategory] = useState<MemoryCategory>('preference');
  const [memSummary, setMemSummary] = useState('');
  const [memLoading, setMemLoading] = useState(false);

  const [voiceOpen, setVoiceOpen] = useState(false);
  const [voiceCallActive, setVoiceCallActive] = useState(false);
  const [voiceSessionId, setVoiceSessionId] = useState<string | null>(null);
  const [voicePartial, setVoicePartial] = useState('');
  const [voiceDraftText, setVoiceDraftText] = useState('');
  const [voiceBytes, setVoiceBytes] = useState(0);
  const [voiceBusy, setVoiceBusy] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const mounted = useRef(true), clientRef = useRef(client); clientRef.current = client;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; abortRef.current?.abort(); };
  }, []);
  const voiceSessionRef = useRef<string | null>(null);
  voiceSessionRef.current = voiceSessionId;

  // Reset conversation state when mode or auth identity changes.
  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    if (voiceSessionRef.current && client) {
      const staleSid = voiceSessionRef.current;
      voiceSessionRef.current = null;
      void client.cancelVoiceDraftSession(staleSid).catch(() => {});
    }
    setVoiceSessionId(null);
    setVoicePartial('');
    setVoiceDraftText('');
    setVoiceBytes(0);
    setMessages([]);
    setConversationId(undefined);
    setActiveRequestId(null);
    setSending(false);
    setCancelling(false);
    setError(null);
    setNotice(null);
    setConversations([]);
    setHistoryEnabled(null);
    setTranscriptMeta(null);
    setMemories([]);
    setMemoryEnabled(null);
    setStreamingText('');
    setStreamPhase(null);
    if (client && (mode === 'mock' || authStore.hasToken('console'))) {
      void client
        .aiProfiles()
        .then((cat) => {
          setProfiles(cat.profiles);
          setPurposeProfiles(cat.purpose_profiles ?? {});
          setRuntimeLimits(cat.runtime_limits ?? null);
        })
        .catch(() => {
          setProfiles([]);
          setPurposeProfiles({});
          setRuntimeLimits(null);
        });
    } else {
      setProfiles([]);
      setPurposeProfiles({});
      setRuntimeLimits(null);
    }
  }, [mode, authRevision, client, authStore]);

  const loadMemories = useCallback(async () => {
    if (!client) return;
    if (mode === 'live' && !authStore.hasToken('console')) {
      setError('Console in-memory token is required to read companion memory.');
      return;
    }
    setMemLoading(true);
    try {
      const list = await client.memories();
      setMemoryEnabled(list.enabled);
      setMemories(list.items);
      setError(null);
    } catch (err) {
      setError(operatorErrorMessage(err, 'Failed to load companion memory.'));
    } finally {
      setMemLoading(false);
    }
  }, [client, mode, authStore]);

  const handleSaveMemory = async () => {
    if (!client || !memKey.trim() || !memSummary.trim()) return;
    setMemLoading(true);
    try {
      await client.upsertMemory({
        key: memKey.trim(),
        category: memCategory,
        summary: memSummary.trim(),
        pinned: true,
      });
      setMemKey('');
      setMemSummary('');
      await loadMemories();
      setNotice('Saved structured companion memory (injected strictly as data-only context).');
    } catch (err) {
      setError(operatorErrorMessage(err, 'Could not save companion memory.'));
    } finally {
      setMemLoading(false);
    }
  };

  const handleDeleteMemory = async (memoryId: string) => {
    if (!client) return;
    try {
      await client.deleteMemory(memoryId);
      setMemories((prev) => prev.filter((item) => item.memory_id !== memoryId));
    } catch (err) {
      setError(operatorErrorMessage(err, 'Could not delete companion memory item.'));
    }
  };

  const handleOpenVoiceSession = async () => {
    if (!client || voiceBusy) return;
    stopReplySpeech();
    setVoiceBusy(true);
    setError(null);
    try {
      const sess = await client.openVoiceDraftSession();
      setVoiceSessionId(sess.session_id);
      setVoicePartial('');
      setVoiceDraftText('');
      setVoiceBytes(0);
      setNotice(
        `Opened progressive ASR draft session (${sess.language}, gen ${sess.generation}). Push PCM16 chunks, then finalize to review draft.`,
      );
    } catch (err) {
      setError(operatorErrorMessage(err, 'Could not open progressive voice draft session.'));
    } finally {
      setVoiceBusy(false);
    }
  };

  const handlePushVoiceChunk = async () => {
    if (!client || !voiceSessionId || voiceBusy) return;
    setVoiceBusy(true);
    setError(null);
    try {
      const chunk = new Uint8Array(3200);
      const res = await client.pushVoiceDraftChunk(voiceSessionId, chunk);
      setVoiceBytes(res.received_bytes);
      if (res.partial_text) {
        setVoicePartial(res.partial_text);
      }
    } catch (err) {
      setVoiceSessionId(null);
      setError(operatorErrorMessage(err, 'Progressive PCM16 chunk upload failed.'));
    } finally {
      setVoiceBusy(false);
    }
  };

  const handleFinalizeVoiceSession = async () => {
    if (!client || !voiceSessionId || voiceBusy) return;
    setVoiceBusy(true);
    setError(null);
    try {
      const sid = voiceSessionId;
      setVoiceSessionId(null);
      const finalDraft = await client.finalizeVoiceDraftSession(sid);
      setVoicePartial('');
      setVoiceDraftText(finalDraft.text);
      setNotice('Voice draft ready. Review or edit before inserting into chat composer.');
    } catch (err) {
      setError(operatorErrorMessage(err, 'Could not finalize progressive voice draft.'));
    } finally {
      setVoiceBusy(false);
    }
  };

  const handleCancelVoiceSession = async () => {
    if (!client || !voiceSessionId) return;
    const sid = voiceSessionId;
    setVoiceSessionId(null);
    setVoicePartial('');
    setVoiceBytes(0);
    await client.cancelVoiceDraftSession(sid).catch(() => {});
  };

  const loadConversations = useCallback(async () => {
    if (!client) return;
    if (mode === 'live' && !authStore.hasToken('console')) {
      setError('Console in-memory token is required to load conversation history.');
      return;
    }
    setHistoryLoading(true);
    try {
      const result = await client.chatConversations();
      setHistoryEnabled(result.enabled);
      setConversations(result.conversations);
      setError(null);
    } catch (err) {
      setError(operatorErrorMessage(err, 'Failed to load conversation history.'));
    } finally {
      setHistoryLoading(false);
    }
  }, [client, mode, authStore]);

  const openSavedConversation = async (id: string) => {
    if (!client) return;
    setHistoryLoading(true);
    try {
      const transcript = await client.chatConversation(id);
      setConversationId(transcript.conversation_id);
      setTranscriptMeta({
        format: transcript.history_format,
        contextStatus: transcript.context_status,
      });
      setMessages(
        transcript.messages.map((m, idx) => ({
          id: `${id}-${idx}`,
          role: m.role,
          content: m.content,
        })),
      );
      setHistoryOpen(false);
      setNotice('Loaded saved conversation. Historical tool calls are never auto-replayed.');
    } catch (err) {
      setError(operatorErrorMessage(err, 'Could not open saved conversation.'));
    } finally {
      setHistoryLoading(false);
    }
  };

  const deleteSavedConversation = async (id: string) => {
    if (!client) return;
    try {
      await client.deleteChatConversation(id);
      setConversations((prev) => prev.filter((item) => item.conversation_id !== id));
      if (conversationId === id) {
        setConversationId(undefined);
        setMessages([]);
      }
    } catch (err) {
      setError(operatorErrorMessage(err, 'Could not delete conversation.'));
    }
  };

  const handleSend = async () => {
    const trimmed = input.trim();
    if (!trimmed || sending || abortRef.current || !mounted.current || authStore.getRevision() !== authRevision) return;
    if (!client) {
      setError('Configure a valid HTTPS backend URL in Settings or switch to Mock Mode.');
      return;
    }
    if (mode === 'live' && !authStore.hasToken('console')) {
      setError('Enter the Console in-memory token in Settings before sending chat requests.');
      return;
    }

    const requestId = generateChatRequestId();
    const controller = new AbortController();
    const revision = authStore.getRevision(), source = client;
    const current = () => mounted.current && abortRef.current === controller
      && authStore.getRevision() === revision && clientRef.current === source;
    abortRef.current = controller;
    setActiveRequestId(requestId);
    setSending(true);
    setError(null);
    setNotice(null);
    setInput('');

    setMessages((prev) => [
      ...prev,
      { id: `u-${requestId}`, role: 'user', content: trimmed },
    ]);

    let partialStreamText = '';
    setStreamingText('');
    setStreamPhase('CONNECTING');

    try {
      const resp = await client.streamChat(
        trimmed,
        selectedDeviceId ?? undefined,
        conversationId,
        (ev) => {
          if (!current()) return;
          if (ev.type === 'interaction.phase_changed' && typeof ev.payload.phase === 'string') {
            setStreamPhase(ev.payload.phase);
          } else if (ev.type === 'response.started') {
            setStreamPhase('STREAMING');
          } else if (ev.type === 'response.delta' && typeof ev.payload.text === 'string') {
            partialStreamText += ev.payload.text;
            setStreamingText(partialStreamText);
          } else if (ev.type === 'approval.required') {
            setStreamPhase('WAITING_APPROVAL');
          }
        },
        {
          requestId,
          modelProfileId: selectedProfileId,
          modelPurpose: selectedProfileId === null ? selectedPurpose : null,
          maxModelCalls,
          signal: controller.signal,
        },
      );
      if (!current() || controller.signal.aborted) return;
      setConversationId(resp.conversation_id);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${requestId}`,
          role: 'assistant',
          content: resp.text,
          taskId: validWorkflowTaskId(resp.task_id) ? resp.task_id : undefined,
          toolCalls: resp.tool_calls,
          backend: resp.ai_backend,
          modelCalls: resp.model_calls ?? null,
          aiUsage: resp.ai_usage ?? null,
          profileId: typeof resp.ai_profile_id === 'string' && /^[a-z0-9][a-z0-9_-]{0,31}$/.exec(resp.ai_profile_id)?.[0] === resp.ai_profile_id
            ? resp.ai_profile_id : null,
          routingReason: routingReasonLabel(resp.ai_routing_reason),
        },
      ]);
    } catch (err) {
      if (!current()) return;
      if (err instanceof ChatStreamError && validWorkflowTaskId(err.taskId)) {
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${requestId}`,
            role: 'assistant',
            content: partialStreamText
              ? `${partialStreamText}\n\n[Stream interrupted — inspect retained task & approvals below before retrying.]`
              : '[Stream interrupted before text completed — inspect retained task & approvals below before retrying.]',
            taskId: err.taskId!,
            backend: 'interrupted_stream',
          },
        ]);
      }
      if (controller.signal.aborted) {
        setNotice(
          'Request connection aborted locally. Already-executed side effects or pending approvals are NOT automatically rolled back.',
        );
      } else {
        setError(operatorErrorMessage(err, 'Chat request failed.'));
      }
    } finally {
      if (current()) {
        abortRef.current = null;
        setActiveRequestId(null);
        setSending(false);
        setCancelling(false);
        setStreamingText('');
        setStreamPhase(null);
      }
    }
  };

  const handleCancelActive = async () => {
    if (!client || !activeRequestId || cancelling) return;
    setCancelling(true);
    try {
      const confirmation = await client.cancelChatRequest(activeRequestId);
      setNotice(
        confirmation.state === 'CANCEL_REQUESTED'
          ? 'Server registered cancellation for remaining work. Pending approvals still require explicit review; device STOP remains independent.'
          : 'Chat request had already finished on the server.',
      );
    } catch (err) {
      setError(operatorErrorMessage(err, 'Could not confirm cancellation with server.'));
    } finally {
      abortRef.current?.abort();
      setCancelling(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={styles.toolbar}>
        <Pressable
          style={styles.toolbarBtn}
          onPress={() => {
            const next = !historyOpen;
            setHistoryOpen(next);
            if (next) void loadConversations();
          }}
        >
          <Text style={styles.toolbarBtnText}>
            {historyOpen ? 'Close History' : 'History'}
          </Text>
        </Pressable>
        <Pressable
          style={styles.toolbarBtn}
          onPress={() => {
            setConversationId(undefined);
            setVoiceOpen(false);
            setTranscriptMeta(null);
            setMessages([]);
            setNotice(null);
            setError(null);
          }}
        >
          <Text style={styles.toolbarBtnText}>New Chat</Text>
        </Pressable>
        <Pressable
          style={styles.toolbarBtn}
          onPress={() => {
            const next = !memoryOpen;
            setMemoryOpen(next);
            if (next) void loadMemories();
          }}
        >
          <Text style={styles.toolbarBtnText}>
            {memoryOpen ? 'Close Memory' : 'Memory'}
          </Text>
        </Pressable>
        <Pressable
          style={[styles.toolbarBtn, voiceOpen && styles.profileChipActive]}
          onPress={() => setVoiceOpen((prev) => !prev)}
        >
          <Text style={styles.toolbarBtnText}>
            {voiceOpen ? 'Close Voice' : 'Voice Draft'}
          </Text>
        </Pressable>
      </View>

      {voiceOpen ? (
        <View style={styles.historyBox}>
          <View style={styles.historyHeader}>
            <Text style={styles.historyTitle}>Voice Draft</Text>
            {voiceBusy ? <ActivityIndicator size="small" color={colors.accent} /> : null}
          </View>
          <NativeVoiceInput
            key={conversationId ?? 'new'}
            onUseDraft={setInput}
            disabled={sending || voiceSessionId !== null || voiceCallActive}
          />
          <VoiceCallPanel
            key={`vcall-${conversationId ?? 'new'}`}
            disabled={sending || voiceSessionId !== null}
            conversationId={conversationId}
            selectedProfileId={selectedProfileId}
            maxModelCalls={maxModelCalls}
            onActiveChange={setVoiceCallActive}
            onTurnDispatched={(reqId, userText) => {
              setMessages((prev) => [
                ...prev,
                { id: `u-${reqId}`, role: 'user', content: userText },
              ]);
            }}
            onTurnCompleted={({ requestId, response }) => {
              setConversationId(response.conversation_id);
              setMessages((prev) => [
                ...prev,
                {
                  id: `a-${requestId}`,
                  role: 'assistant',
                  content: response.text,
                  toolCalls: response.tool_calls,
                  backend: response.ai_backend,
                  modelCalls: response.model_calls ?? null,
                  aiUsage: response.ai_usage ?? null,
                  profileId:
                    typeof response.ai_profile_id === 'string' &&
                    /^[a-z0-9][a-z0-9_-]{0,31}$/.exec(response.ai_profile_id)?.[0] ===
                      response.ai_profile_id
                      ? response.ai_profile_id
                      : null,
                },
              ]);
            }}
          />
          {mode === 'mock' ? <>
          <Text style={styles.mutedText}>Synthetic PCM session demo</Text>
          <View style={styles.profileBar}>
            {!voiceSessionId ? (
              <Pressable
                style={styles.toolbarBtn}
                disabled={voiceBusy || sending}
                onPress={() => void handleOpenVoiceSession()}
              >
                <Text style={styles.toolbarBtnText}>Start Session</Text>
              </Pressable>
            ) : (
              <>
                <Pressable
                  style={styles.toolbarBtn}
                  disabled={voiceBusy}
                  onPress={() => void handlePushVoiceChunk()}
                >
                  <Text style={styles.toolbarBtnText}>+100ms PCM16 ({voiceBytes} B)</Text>
                </Pressable>
                <Pressable
                  style={styles.toolbarBtn}
                  disabled={voiceBusy || voiceBytes < 3200}
                  onPress={() => void handleFinalizeVoiceSession()}
                >
                  <Text style={styles.toolbarBtnText}>Finalize Draft</Text>
                </Pressable>
                <Pressable
                  style={styles.deleteBtn}
                  disabled={voiceBusy}
                  onPress={() => void handleCancelVoiceSession()}
                >
                  <Text style={styles.deleteBtnText}>Cancel</Text>
                </Pressable>
              </>
            )}
          </View>
          {voicePartial ? (
            <Text style={styles.mutedText}>Live Partial Preview: {voicePartial}</Text>
          ) : null}
          {voiceDraftText ? (
            <View style={styles.memInputRow}>
              <TextInput
                style={styles.memInputSummary}
                value={voiceDraftText}
                onChangeText={setVoiceDraftText}
                placeholder="Editable recognized draft"
                placeholderTextColor={colors.textMuted}
                maxLength={2000}
              />
              <Pressable
                style={styles.toolbarBtn}
                onPress={() => {
                  if (voiceDraftText.trim()) {
                    setInput(voiceDraftText.trim());
                    setVoiceDraftText('');
                  }
                }}
              >
                <Text style={styles.toolbarBtnText}>Use Draft</Text>
              </Pressable>
              <Pressable style={styles.deleteBtn} onPress={() => setVoiceDraftText('')}>
                <Text style={styles.deleteBtnText}>Discard</Text>
              </Pressable>
            </View>
          ) : null}
          </> : null}
        </View>
      ) : null}

      {profiles.length > 0 ? (
        <View style={styles.profileBar}>
          <Pressable
            style={[
              styles.profileChip,
              selectedProfileId === null && selectedPurpose === null && styles.profileChipActive,
            ]}
            onPress={() => {
              setSelectedProfileId(null);
              setSelectedPurpose(null);
            }}
          >
            <Text style={styles.profileChipText}>Default Model</Text>
          </Pressable>
          {profiles.map((prof) => (
            <Pressable
              key={prof.id}
              style={[styles.profileChip, selectedProfileId === prof.id && styles.profileChipActive]}
              onPress={() => {
                setSelectedProfileId(prof.id);
                setSelectedPurpose(null);
              }}
            >
              <Text style={styles.profileChipText}>{prof.label}</Text>
            </Pressable>
          ))}
          {CHAT_PURPOSES.filter((p) => p !== 'DEFAULT_CHAT').map((purpose) => {
            const mapped = purposeProfiles[purpose];
            return (
              <Pressable
                key={purpose}
                style={[
                  styles.profileChip,
                  selectedProfileId === null && selectedPurpose === purpose && styles.profileChipActive,
                ]}
                onPress={() => {
                  setSelectedProfileId(null);
                  setSelectedPurpose((prev) => (prev === purpose ? null : purpose));
                }}
              >
                <Text style={styles.profileChipText}>
                  {purpose.replace('_', ' ')}
                  {mapped ? ` (${mapped})` : ''}
                </Text>
              </Pressable>
            );
          })}
          {([1, 3, 5] as const).map((cap) => (
            <Pressable
              key={`cap-${cap}`}
              style={[styles.profileChip, maxModelCalls === cap && styles.profileChipActive]}
              onPress={() => setMaxModelCalls(cap)}
            >
              <Text style={styles.profileChipText}>Max {cap} calls</Text>
            </Pressable>
          ))}
          {(() => {
            const effectiveId =
              selectedProfileId ??
              (selectedPurpose ? purposeProfiles[selectedPurpose] : purposeProfiles.DEFAULT_CHAT) ??
              profiles.find((p) => p.active)?.id ??
              profiles[0]?.id;
            const prof = profiles.find((p) => p.id === effectiveId);
            const budget = prof?.context_budget;
            if (!budget && !runtimeLimits) return null;
            return (
              <Text style={styles.mutedText}>
                {budget
                  ? `Context budget: ~${budget.estimated_input_token_limit} est. tokens (${budget.input_byte_limit} B, ${budget.window_source}, UTF8/2 estimate)`
                  : ''}
                {runtimeLimits ? ` · deadline ${runtimeLimits.run_deadline_s}s · ${runtimeLimits.retry_policy}` : ''}
              </Text>
            );
          })()}
        </View>
      ) : null}

      {memoryOpen ? (
        <View style={styles.historyBox}>
          <View style={styles.historyHeader}>
            <Text style={styles.historyTitle}>Companion Memory (Data-Only)</Text>
            {memLoading ? <ActivityIndicator size="small" color={colors.accent} /> : null}
          </View>
          {memoryEnabled === false ? (
            <Text style={styles.mutedText}>Companion memory DB is disabled on this server.</Text>
          ) : (
            <>
              <View style={styles.memInputRow}>
                <TextInput
                  style={styles.memInputKey}
                  value={memKey}
                  onChangeText={setMemKey}
                  placeholder="Key"
                  placeholderTextColor={colors.textMuted}
                  maxLength={64}
                />
                <TextInput
                  style={styles.memInputSummary}
                  value={memSummary}
                  onChangeText={setMemSummary}
                  placeholder="Preference or fact summary"
                  placeholderTextColor={colors.textMuted}
                  maxLength={280}
                />
                <Pressable style={styles.toolbarBtn} onPress={() => void handleSaveMemory()}>
                  <Text style={styles.toolbarBtnText}>Save</Text>
                </Pressable>
              </View>
              <View style={styles.profileBar}>
                {(['preference', 'profile', 'fact', 'routine', 'note'] as const).map((cat) => (
                  <Pressable
                    key={cat}
                    style={[styles.profileChip, memCategory === cat && styles.profileChipActive]}
                    onPress={() => setMemCategory(cat)}
                  >
                    <Text style={styles.profileChipText}>{cat}</Text>
                  </Pressable>
                ))}
              </View>
              <ScrollView style={styles.historyList}>
                {memories.map((m) => (
                  <View key={m.memory_id} style={styles.historyRow}>
                    <View style={styles.historySelect}>
                      <Text style={styles.historyItemTitle}>
                        [{m.category}] {m.key}
                      </Text>
                      <Text style={styles.mutedText}>{m.summary}</Text>
                    </View>
                    <Pressable
                      style={styles.deleteBtn}
                      onPress={() => void handleDeleteMemory(m.memory_id)}
                    >
                      <Text style={styles.deleteBtnText}>Delete</Text>
                    </Pressable>
                  </View>
                ))}
              </ScrollView>
            </>
          )}
        </View>
      ) : null}

      {historyOpen ? (
        <View style={styles.historyBox}>
          <View style={styles.historyHeader}>
            <Text style={styles.historyTitle}>Saved Conversations</Text>
            {historyLoading ? <ActivityIndicator size="small" color={colors.accent} /> : null}
          </View>
          {historyEnabled === false ? (
            <Text style={styles.mutedText}>
              Backend conversation history is disabled on this server.
            </Text>
          ) : conversations.length === 0 ? (
            <Text style={styles.mutedText}>No saved conversations yet.</Text>
          ) : (
            <ScrollView style={styles.historyList}>
              {conversations.map((item) => (
                <View key={item.conversation_id} style={styles.historyRow}>
                  <Pressable
                    style={styles.historySelect}
                    onPress={() => void openSavedConversation(item.conversation_id)}
                  >
                    <Text style={styles.historyItemTitle} numberOfLines={1}>
                      {item.title}
                    </Text>
                    <Text style={styles.mutedText}>{item.pairs} turns</Text>
                  </Pressable>
                  <Pressable
                    style={styles.deleteBtn}
                    onPress={() => void deleteSavedConversation(item.conversation_id)}
                  >
                    <Text style={styles.deleteBtnText}>Delete</Text>
                  </Pressable>
                </View>
              ))}
            </ScrollView>
          )}
        </View>
      ) : null}

      {transcriptMeta?.contextStatus && transcriptMeta.contextStatus !== 'READY' ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>
            {transcriptMeta.contextStatus === 'UNRESOLVED_TURN'
              ? 'History status: UNRESOLVED_TURN — a prior turn in this conversation was interrupted or unconfirmed. Check device/tool state first, then start a New Chat rather than replaying actions.'
              : transcriptMeta.contextStatus === 'CONTEXT_TOO_LARGE'
                ? 'History status: CONTEXT_TOO_LARGE — saved turns remain viewable in full, but exceed the continuation budget. Tap New Chat to continue.'
                : 'History status: LEGACY_UNKNOWN (v1) — turn completeness cannot be verified. Tap New Chat and restate required context.'}
          </Text>
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}
      {notice ? (
        <View style={styles.noticeBanner}>
          <Text style={styles.noticeText}>{notice}</Text>
        </View>
      ) : null}

      {sending && (streamPhase || streamingText) ? (
        <View style={styles.noticeBanner}>
          <Text style={styles.noticeText}>
            Live stream ({streamPhase ?? 'RUNNING'})
            {streamingText ? `: ${streamingText}` : '…'}
          </Text>
        </View>
      ) : null}

      <FlatList
        data={messages}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.messageList}
        ListEmptyComponent={
          <View style={styles.emptyState}>
            <Text style={styles.emptyTitle}>CoCo Companion Chat</Text>
            <Text style={styles.emptySubtitle}>
              {mode === 'mock'
                ? 'Running in synthetic Mock Mode. Try typing "beep", "forward", or "stop" to test the UI contract without hardware.'
                : 'Connected to your configured CoCo OS backend (/api/chat). All tool policies and approvals are enforced server-side.'}
            </Text>
          </View>
        }
        renderItem={({ item }) => (
          <View
            style={[
              styles.bubble,
              item.role === 'user' ? styles.userBubble : styles.assistantBubble,
            ]}
          >
            <Text
              style={[
                styles.bubbleRole,
                item.role === 'user' ? styles.userRoleText : styles.assistantRoleText,
              ]}
            >
              {item.role === 'user'
                ? 'You'
                : `CoCo (${item.backend ?? 'assistant'}${item.profileId ? ` · ${item.profileId}` : ''}${
                    item.routingReason ? ` · ${item.routingReason}` : ''
                  }${
                    item.modelCalls ? ` · calls ${item.modelCalls.used}/${item.modelCalls.limit}` : ''
                  })`}
            </Text>
            <Text
              style={[
                styles.bubbleText,
                item.role === 'user' ? styles.userText : styles.assistantText,
              ]}
            >
              {item.content}
            </Text>
            {item.toolCalls?.map((call, idx) => (
              <ToolCallCard key={`${item.id}-tc-${idx}`} call={call} />
            ))}
            {item.backend === 'openai_compatible' ? <AiUsageReadout usage={item.aiUsage} /> : null}
            {item.taskId ? <View>
              <Text selectable style={styles.mutedText}>Request task: {item.taskId}</Text>
              <TaskToolTrace taskId={item.taskId} />
            </View> : null}
            {item.role === 'assistant' ? <ReplySpeechButton text={item.content} /> : null}
          </View>
        )}
      />

      <View style={styles.composer}>
        <TextInput
          style={styles.input}
          value={input}
          onChangeText={setInput}
          placeholder={
            selectedDeviceId
              ? `Message CoCo (target: ${selectedDeviceId})...`
              : 'Message CoCo...'
          }
          placeholderTextColor={colors.textMuted}
          editable={!sending}
          multiline
          maxLength={2000}
        />
        {sending ? (
          <Pressable
            style={styles.cancelBtn}
            onPress={() => void handleCancelActive()}
            disabled={cancelling}
          >
            <Text style={styles.cancelBtnText}>{cancelling ? '...' : 'Cancel'}</Text>
          </Pressable>
        ) : (
          <Pressable
            style={[styles.sendBtn, !input.trim() && styles.sendBtnDisabled]}
            onPress={() => void handleSend()}
            disabled={!input.trim()}
          >
            <Text style={styles.sendBtnText}>Send</Text>
          </Pressable>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  toolbar: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  toolbarBtn: {
    minHeight: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolbarBtnText: { fontSize: 12, fontWeight: '700', color: colors.textPrimary },
  todoBtn: { backgroundColor: colors.warningSoft },
  todoBtnText: { fontSize: 12, fontWeight: '700', color: colors.warning },
  profileBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingHorizontal: spacing.lg,
    paddingVertical: 6,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  profileChip: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceAlt,
  },
  profileChipActive: { backgroundColor: colors.accentSoft },
  profileChipText: { fontSize: 11, fontWeight: '700', color: colors.textPrimary },
  memInputRow: { flexDirection: 'row', gap: 6, alignItems: 'center' },
  memInputKey: {
    width: 90,
    minHeight: 36,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.sm,
    paddingHorizontal: 8,
    fontSize: 12,
    color: colors.textPrimary,
  },
  memInputSummary: {
    flex: 1,
    minHeight: 36,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.sm,
    paddingHorizontal: 8,
    fontSize: 12,
    color: colors.textPrimary,
  },
  historyBox: {
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    padding: spacing.md,
    maxHeight: 190,
    gap: spacing.xs,
  },
  historyHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  historyTitle: { fontSize: 13, fontWeight: '700', color: colors.textPrimary },
  historyList: { maxHeight: 140 },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  historySelect: { flex: 1, paddingRight: spacing.sm },
  historyItemTitle: { fontSize: 13, fontWeight: '600', color: colors.textPrimary },
  deleteBtn: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRadius: radii.sm,
    backgroundColor: colors.dangerSoft,
  },
  deleteBtnText: { fontSize: 11, fontWeight: '700', color: colors.danger },
  errorBanner: {
    backgroundColor: colors.dangerSoft,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  errorText: { color: colors.dangerDark, fontSize: 12, fontWeight: '600' },
  noticeBanner: {
    backgroundColor: colors.accentSoft,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  noticeText: { color: colors.accentDark, fontSize: 12, fontWeight: '600' },
  messageList: { padding: spacing.lg, gap: spacing.md, flexGrow: 1 },
  emptyState: { marginTop: 40, alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg },
  emptyTitle: { fontSize: 18, fontWeight: '800', color: colors.textPrimary },
  emptySubtitle: { fontSize: 13, color: colors.textSecondary, textAlign: 'center', lineHeight: 20 },
  bubble: {
    padding: spacing.md,
    borderRadius: radii.md,
    maxWidth: '92%',
    gap: 4,
  },
  userBubble: { alignSelf: 'flex-end', backgroundColor: colors.accent },
  assistantBubble: {
    alignSelf: 'flex-start',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  bubbleRole: { fontSize: 11, fontWeight: '700' },
  userRoleText: { color: '#e0f2fe' },
  assistantRoleText: { color: colors.textMuted },
  bubbleText: { fontSize: 14, lineHeight: 20 },
  userText: { color: '#ffffff' },
  assistantText: { color: colors.textPrimary },
  mutedText: { fontSize: 12, color: colors.textMuted },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
    padding: spacing.md,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  input: {
    flex: 1,
    minHeight: MIN_TOUCH_TARGET,
    maxHeight: 110,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.textPrimary,
  },
  sendBtn: {
    minWidth: 72,
    minHeight: MIN_TOUCH_TARGET,
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  sendBtnDisabled: { opacity: 0.45 },
  sendBtnText: { color: '#ffffff', fontWeight: '800', fontSize: 14 },
  cancelBtn: {
    minWidth: 76,
    minHeight: MIN_TOUCH_TARGET,
    backgroundColor: colors.warning,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  cancelBtnText: { color: '#ffffff', fontWeight: '800', fontSize: 13 },
});
