import 'package:flutter/material.dart';

enum AppRole { console, approver, audit }

class _RoleTokenController extends TextEditingController {
  // ValueNotifier's default diagnostics include the full editing value.
  @override
  String toString() => 'RoleTokenController(<redacted>)';
}

/// Runtime connection values. Never serialize, persist, or log this object.
class RuntimeSettings {
  const RuntimeSettings({
    required this.backendUrl,
    required this.role,
    required this.token,
    required this.useMock,
  });

  final Uri? backendUrl;
  final AppRole role;
  final String token;
  final bool useMock;
}

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({
    super.key,
    this.initialBackendUrl,
    this.initialRole = AppRole.console,
    this.initialUseMock = true,
    required this.onApply,
    required this.onClearHistory,
  });

  final Uri? initialBackendUrl;
  final AppRole initialRole;
  final bool initialUseMock;
  final ValueChanged<RuntimeSettings> onApply;
  final Future<void> Function() onClearHistory;

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _backendController;
  // Controllers and API clients are the only holders of role tokens. These
  // fields have no restoration ID, autofill, or persistence integration.
  final _tokenControllers = {
    for (final role in AppRole.values) role: _RoleTokenController(),
  };
  late AppRole _role;
  late bool _useMock;
  bool _clearing = false;

  @override
  void initState() {
    super.initState();
    _backendController =
        TextEditingController(text: widget.initialBackendUrl?.toString() ?? '');
    _role = widget.initialRole;
    _useMock = widget.initialUseMock;
  }

  String? _validateBackend(String? value) {
    final text = value?.trim() ?? '';
    if (text.isEmpty) {
      return _useMock ? null : 'Enter a backend URL for live mode.';
    }
    final uri = Uri.tryParse(text);
    if (uri == null ||
        !['http', 'https'].contains(uri.scheme) ||
        uri.host.isEmpty ||
        uri.userInfo.isNotEmpty ||
        uri.hasQuery ||
        uri.hasFragment) {
      return 'Use an HTTP(S) URL without credentials, a query, or a fragment.';
    }
    return null;
  }

  String? _validateToken(String? value) {
    final token = value ?? '';
    if (token.contains(RegExp(r'[\r\n]'))) {
      return 'The role token must be on one line.';
    }
    if (!_useMock && token.trim().isEmpty) {
      return 'Enter the token for the selected role.';
    }
    return null;
  }

  void _showMessage(String message) {
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(message)));
  }

  void _apply() {
    if (!_formKey.currentState!.validate()) return;
    FocusScope.of(context).unfocus();
    final backend = _backendController.text.trim();
    try {
      widget.onApply(RuntimeSettings(
        backendUrl: backend.isEmpty ? null : Uri.parse(backend),
        role: _role,
        token: _tokenControllers[_role]!.text,
        useMock: _useMock,
      ));
      _showMessage('Settings applied.');
    } catch (_) {
      // Errors can contain credentials or user input; never display or log them.
      _showMessage('Unable to apply settings.');
    }
  }

  Future<void> _clearHistory() async {
    if (_clearing) return;
    setState(() => _clearing = true);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Clear chat history?'),
        content: const Text(
          'Delete all chat history stored on this device, for every backend '
          'and role? This cannot be undone.',
        ),
        actions: [
          TextButton(
            key: const ValueKey('cancel-clear-history'),
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            key: const ValueKey('confirm-clear-history'),
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Clear history'),
          ),
        ],
      ),
    );
    if (!mounted) return;
    try {
      if (confirmed == true) {
        await widget.onClearHistory();
        if (mounted) _showMessage('Chat history cleared.');
      }
    } catch (_) {
      if (mounted) _showMessage('Unable to clear chat history. Try again.');
    } finally {
      if (mounted) setState(() => _clearing = false);
    }
  }

  @override
  void dispose() {
    _backendController.dispose();
    for (final controller in _tokenControllers.values) {
      controller.clear();
      controller.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Settings')),
      body: SafeArea(
        child: Form(
          key: _formKey,
          child: ListView(
            padding: const EdgeInsets.all(24),
            children: [
              TextFormField(
                key: const ValueKey('backend-url'),
                controller: _backendController,
                decoration: const InputDecoration(labelText: 'Backend URL'),
                keyboardType: TextInputType.url,
                autocorrect: false,
                enableSuggestions: false,
                validator: _validateBackend,
              ),
              const SizedBox(height: 16),
              DropdownButtonFormField<AppRole>(
                key: const ValueKey('settings-role'),
                value: _role,
                decoration: const InputDecoration(labelText: 'Role'),
                items: [
                  for (final role in AppRole.values)
                    DropdownMenuItem(value: role, child: Text(role.name)),
                ],
                onChanged: (role) {
                  if (role != null) setState(() => _role = role);
                },
              ),
              const SizedBox(height: 16),
              TextFormField(
                key: const ValueKey('role-token'),
                controller: _tokenControllers[_role],
                decoration: const InputDecoration(
                  labelText: 'Role token',
                  helperText: 'Kept in memory only for this session.',
                ),
                obscureText: true,
                autocorrect: false,
                enableSuggestions: false,
                enableIMEPersonalizedLearning: false,
                autofillHints: const [],
                keyboardType: TextInputType.visiblePassword,
                smartDashesType: SmartDashesType.disabled,
                smartQuotesType: SmartQuotesType.disabled,
                validator: _validateToken,
              ),
              const SizedBox(height: 16),
              SwitchListTile(
                key: const ValueKey('mock-mode'),
                contentPadding: EdgeInsets.zero,
                title: const Text('Mock mode'),
                subtitle:
                    const Text('Use mock chat replies without connecting.'),
                value: _useMock,
                onChanged: (value) => setState(() => _useMock = value),
              ),
              const SizedBox(height: 16),
              FilledButton(
                key: const ValueKey('apply-settings'),
                onPressed: _clearing ? null : _apply,
                child: const Text('Apply settings'),
              ),
              const Divider(height: 48),
              OutlinedButton.icon(
                key: const ValueKey('clear-history'),
                onPressed: _clearing ? null : _clearHistory,
                icon: const Icon(Icons.delete_outline),
                label: const Text('Clear history'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

