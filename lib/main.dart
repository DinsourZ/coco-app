import 'package:flutter/material.dart';

import 'api.dart';
import 'approvals_screen.dart';
import 'devices_screen.dart';
import 'history_store.dart';
import 'pairing_screen.dart';

void main() => runApp(const CoCoApp());

class CoCoApp extends StatelessWidget {
  const CoCoApp({
    super.key,
    this.useMock = true,
    this.api,
    this.historyStore,
    this.historyRole = 'user',
  });

  final bool useMock;
  final CoCoApi? api;
  final ChatHistoryStore? historyStore;
  final String historyRole;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'CoCo App',
      home: MainNavigationScreen(
        useMock: useMock,
        api: api,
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
    this.historyStore,
    this.historyRole = 'user',
  });

  final bool useMock;
  final CoCoApi? api;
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

  CoCoApi? _approvalsApi(MainNavigationScreen screen) =>
      !screen.useMock || _visitedTabs.contains(_approvalsTabIndex)
          ? screen.api
          : null;

  @override
  void didUpdateWidget(covariant MainNavigationScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(_approvalsApi(oldWidget), _approvalsApi(widget))) {
      _pendingApprovalCount = 0;
    }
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
            useMock: widget.useMock,
            api: widget.api,
            historyStore: widget.historyStore,
            historyRole: widget.historyRole,
          ),
          if (_visitedTabs.contains(1))
            DevicesScreen(api: widget.api)
          else
            const SizedBox.shrink(),
          if (_visitedTabs.contains(2))
            PairingScreen(api: widget.api)
          else
            const SizedBox.shrink(),
          ApprovalsScreen(
            api: _approvalsApi(widget),
            isActive: _selectedIndex == _approvalsTabIndex,
            onPendingCountChanged: _updatePendingApprovalCount,
          ),
        ],
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _selectedIndex,
        onDestinationSelected: (index) {
          FocusScope.of(context).unfocus();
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
  });

  final bool useMock;
  final CoCoApi? api;
  final ChatHistoryStore? historyStore;

  /// The runtime chat role used to keep histories isolated on this device.
  final String historyRole;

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
    final api = screen.api;
    if (api == null) return null;
    return ChatHistoryStore(backendUrl: api.baseUrl, role: screen.historyRole);
  }

  @override
  void didUpdateWidget(covariant ChatScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    final oldUrl = oldWidget.api?.baseUrl;
    final newUrl = widget.api?.baseUrl;
    if (oldWidget.historyStore != widget.historyStore ||
        oldUrl != newUrl ||
        oldWidget.historyRole != widget.historyRole) {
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
    bool isCurrent() => mounted && generation == _historyLoadGeneration;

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
      await _saveMessage(store, 'assistant', reply);
    } catch (_) {
      const failureMessage = 'Unable to send the message.';
      if (isCurrent()) _appendMessage('CoCo: $failureMessage');
      await _saveMessage(store, 'assistant', failureMessage);
    } finally {
      if (isCurrent()) setState(() => _sending = false);
    }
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

