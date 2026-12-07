import 'dart:async';

import 'package:flutter/material.dart';

import 'api.dart';
import 'approvals_screen.dart';
import 'devices_screen.dart';
import 'history_store.dart';
import 'pairing_screen.dart';
import 'settings_screen.dart';

void main() => runApp(const CoCoApp());

class CoCoApp extends StatelessWidget {
  const CoCoApp({
    super.key,
    this.useMock = true,
    this.api,
    this.apiFactory,
    this.historyStore,
    this.historyRole = 'user',
  });

  final bool useMock;
  final CoCoApi? api;
  final CoCoApiFactory? apiFactory;
  final ChatHistoryStore? historyStore;
  final String historyRole;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'CoCo App',
      home: MainNavigationScreen(
        useMock: useMock,
        api: api,
        apiFactory: apiFactory,
        historyStore: historyStore,
        historyRole: historyRole,
      ),
    );
  }
}

class MainNavigationScreen extends StatefulWidget {
  const MainNavigationScreen({
    super.key,
    this.useMock = true,
    this.api,
    this.apiFactory,
    this.historyStore,
    this.historyRole = 'user',
  });

  final bool useMock;
  final CoCoApi? api;
  final CoCoApiFactory? apiFactory;
  final ChatHistoryStore? historyStore;
  final String historyRole;

  @override
  State<MainNavigationScreen> createState() => _MainNavigationScreenState();
}

class _MainNavigationScreenState extends State<MainNavigationScreen> {
  static const _approvalsTabIndex = 3;
  int _selectedIndex = 0;
  int _pendingApprovalCount = 0;
  final Set<int> _visitedTabs = {0};
  final _chatKey = GlobalKey<_ChatScreenState>();
  late bool _useMock;
  late CoCoApi? _api;
  late Uri? _backendUrl;
  late String _historyRole;
  CoCoApi? _ownedApi;
  int _settingsRevision = 0;

  CoCoApi? get _approvalsApi =>
      !_useMock || _visitedTabs.contains(_approvalsTabIndex) ? _api : null;

  @override
  void initState() {
    super.initState();
    _useMock = widget.useMock;
    _api = widget.api;
    _backendUrl = widget.api?.baseUrl;
    _historyRole = widget.historyRole;
  }

  @override
  void didUpdateWidget(covariant MainNavigationScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.api, widget.api) ||
        oldWidget.useMock != widget.useMock ||
        oldWidget.historyRole != widget.historyRole) {
      unawaited(_closeOwnedApi(_ownedApi));
      _ownedApi = null;
      _api = widget.api;
      _backendUrl = widget.api?.baseUrl;
      _useMock = widget.useMock;
      _historyRole = widget.historyRole;
      _settingsRevision++;
      _pendingApprovalCount = 0;
    }
  }

  Future<void> _closeOwnedApi(CoCoApi? api) async {
    try {
      await api?.close();
    } catch (_) {
      // Cleanup errors must not expose transport details or credentials.
    }
  }

  void _applySettings(RuntimeSettings settings) {
    final nextApi = settings.useMock
        ? null
        : (widget.apiFactory ?? CoCoApi.new)(
            baseUrl: settings.backendUrl!,
            token: settings.token,
          );
    final previousApi = _ownedApi;
    setState(() {
      _api = _ownedApi = nextApi;
      _backendUrl = settings.backendUrl;
      _useMock = settings.useMock;
      _historyRole = settings.role.name;
      _pendingApprovalCount = 0;
    });
    unawaited(_closeOwnedApi(previousApi));
  }

  @override
  void dispose() {
    unawaited(_closeOwnedApi(_ownedApi));
    super.dispose();
  }

  void _updatePendingApprovalCount(int count) {
    if (_pendingApprovalCount != count) {
      setState(() => _pendingApprovalCount = count);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: IndexedStack(
        index: _selectedIndex,
        children: [
          ChatScreen(
            key: _chatKey,
            useMock: _useMock,
            api: _api,
            historyStore: widget.historyStore,
            historyRole: _historyRole,
            historyBackendUrl: _backendUrl,
          ),
          if (_visitedTabs.contains(1))
            DevicesScreen(api: _api)
          else
            const SizedBox.shrink(),
          if (_visitedTabs.contains(2))
            PairingScreen(api: _api)
          else
            const SizedBox.shrink(),
          ApprovalsScreen(
            api: _approvalsApi,
            isActive: _selectedIndex == _approvalsTabIndex,
            onPendingCountChanged: _updatePendingApprovalCount,
          ),
          if (_visitedTabs.contains(4))
            SettingsScreen(
              key: ValueKey(_settingsRevision),
              initialBackendUrl: _backendUrl,
              initialRole: AppRole.values.firstWhere(
                (role) => role.name == _historyRole,
                orElse: () => AppRole.console,
              ),
              initialUseMock: _useMock,
              onApply: _applySettings,
              onClearHistory: () => _chatKey.currentState!._clearHistory(),
            )
          else
            const SizedBox.shrink(),
        ],
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _selectedIndex,
        onDestinationSelected: (index) {
          FocusScope.of(context).unfocus();
          ScaffoldMessenger.of(context).hideCurrentSnackBar();
          setState(() {
            _visitedTabs.add(index);
            _selectedIndex = index;
          });
        },
        destinations: [
          const NavigationDestination(
            key: ValueKey('chat-tab'),
            icon: Icon(Icons.chat_bubble_outline),
            label: 'Chat',
          ),
          const NavigationDestination(
            key: ValueKey('devices-tab'),
            icon: Icon(Icons.devices_outlined),
            label: 'Devices',
          ),
          const NavigationDestination(
            key: ValueKey('pairing-tab'),
            icon: Icon(Icons.qr_code),
            label: 'Pairing',
          ),
          NavigationDestination(
            key: const ValueKey('approvals-tab'),
            icon: Badge(
              isLabelVisible: _pendingApprovalCount > 0,
              label: Text(
                '$_pendingApprovalCount',
                semanticsLabel: '$_pendingApprovalCount pending '
                    '${_pendingApprovalCount == 1 ? 'approval' : 'approvals'}',
              ),
              child: const Icon(Icons.fact_check_outlined),
            ),
            label: 'Approvals',
          ),
          const NavigationDestination(
            key: ValueKey('settings-tab'),
            icon: Icon(Icons.settings_outlined),
            label: 'Settings',
          ),
        ],
      ),
    );
  }
}

class ChatScreen extends StatefulWidget {
  const ChatScreen({
    super.key,
    this.useMock = true,
    this.api,
    this.historyStore,
    this.historyRole = 'user',
    this.historyBackendUrl,
  });

  final bool useMock;
  final CoCoApi? api;
  final ChatHistoryStore? historyStore;

  /// The runtime chat role used to keep histories isolated on this device.
  final String historyRole;
  final Uri? historyBackendUrl;

  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> {
  final _controller = TextEditingController();
  final _messages = <String>[];
  late ChatHistoryStore? _historyStore;
  late Future<void> _historyReady;
  int _historyLoadGeneration = 0;
  bool _sending = false;
  int _requestNumber = 0;

  @override
  void initState() {
    super.initState();
    _historyStore = _storeFor(widget);
    _historyReady = _loadHistory();
  }

  ChatHistoryStore? _storeFor(ChatScreen screen) {
    if (screen.historyStore != null) return screen.historyStore;
    final backendUrl = screen.historyBackendUrl ?? screen.api?.baseUrl;
    if (backendUrl == null) return null;
    return ChatHistoryStore(backendUrl: backendUrl, role: screen.historyRole);
  }

  @override
  void didUpdateWidget(covariant ChatScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    final oldUrl = oldWidget.historyBackendUrl ?? oldWidget.api?.baseUrl;
    final newUrl = widget.historyBackendUrl ?? widget.api?.baseUrl;
    if (oldWidget.historyStore != widget.historyStore ||
        oldUrl != newUrl ||
        oldWidget.historyRole != widget.historyRole ||
        oldWidget.useMock != widget.useMock ||
        !identical(oldWidget.api, widget.api)) {
      _historyStore = _storeFor(widget);
      _messages.clear();
      _controller.clear();
      _sending = false;
      _historyReady = _loadHistory();
    }
  }

  Future<void> _loadHistory() async {
    final generation = ++_historyLoadGeneration;
    final store = _historyStore;
    if (store == null) return;
    try {
      final history = await store.load();
      if (!mounted || generation != _historyLoadGeneration) return;
      setState(() {
        _messages
          ..clear()
          ..addAll(history.map(_formatHistoryMessage));
      });
    } catch (_) {
      // Chat remains available if local storage is unavailable.
    }
  }

  String _formatHistoryMessage(ChatHistoryMessage message) =>
      '${message.role == 'user' ? 'You' : 'CoCo'}: ${message.content}';

  void _appendMessage(String message) {
    setState(() {
      _messages.add(message);
      if (_messages.length > ChatHistoryStore.maxMessages) {
        _messages.removeRange(
            0, _messages.length - ChatHistoryStore.maxMessages);
      }
    });
  }

  Future<void> _saveMessage(
    ChatHistoryStore? store,
    String role,
    String content,
  ) async {
    if (store == null) return;
    try {
      await store.addMessage(role: role, content: content);
    } catch (_) {
      // A local persistence failure must not interrupt a chat request.
    }
  }

  Future<void> _send() async {
    final message = _controller.text.trim();
    if (message.isEmpty || _sending) return;

    final generation = _historyLoadGeneration;
    final store = _historyStore;
    final api = widget.api;
    final useMock = widget.useMock;
    final clearRevision = ChatHistoryStore.clearRevision;
    bool historyWasCleared() => clearRevision != ChatHistoryStore.clearRevision;
    bool isCurrent() =>
        mounted && generation == _historyLoadGeneration && !historyWasCleared();

    setState(() => _sending = true);
    await _historyReady;
    if (!isCurrent()) return;

    _appendMessage('You: $message');
    _controller.clear();
    await _saveMessage(store, 'user', message);
    if (!isCurrent()) return;
    try {
      final String reply;
      if (useMock) {
        reply = 'This is a mock reply.';
      } else {
        if (api == null) {
          throw StateError(
              'Real chat requires a runtime-configured API client.');
        }
        final response = await api.postChat({
          'message': message,
          'request_id': '${DateTime.now().microsecondsSinceEpoch}'
              '-${_requestNumber++}',
        });
        final text = response['message'] ?? response['reply'];
        reply = text is String ? text : 'Request submitted.';
      }
      if (isCurrent()) _appendMessage('CoCo: $reply');
      // A response still belongs to its original history after switching
      // identities or leaving the screen.
      if (!historyWasCleared()) await _saveMessage(store, 'assistant', reply);
    } catch (_) {
      const failureMessage = 'Unable to send the message.';
      if (isCurrent()) _appendMessage('CoCo: $failureMessage');
      if (!historyWasCleared()) {
        await _saveMessage(store, 'assistant', failureMessage);
      }
    } finally {
      if (isCurrent()) setState(() => _sending = false);
    }
  }

  Future<void> _clearHistory() async {
    final clearing =
        _historyStore?.clearAll() ?? ChatHistoryStore.clearDeviceHistory();
    setState(() {
      _historyLoadGeneration++;
      _messages.clear();
      _controller.clear();
      _sending = false;
      _historyReady = Future<void>.value();
    });
    await clearing;
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('CoCo Chat')),
      body: SafeArea(
        child: Column(
          children: [
            Expanded(
              child: ListView.builder(
                reverse: true,
                padding: const EdgeInsets.all(16),
                itemCount: _messages.length,
                itemBuilder: (context, index) => Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Text(_messages[_messages.length - 1 - index]),
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.all(16),
              child: Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _controller,
                      decoration: const InputDecoration(labelText: 'Message'),
                      textInputAction: TextInputAction.send,
                      onSubmitted: (_) => _send(),
                    ),
                  ),
                  const SizedBox(width: 8),
                  ElevatedButton(
                    onPressed: _sending ? null : _send,
                    child: const Text('Send'),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

