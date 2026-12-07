import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:path_provider/path_provider.dart';

/// A single message in the locally persisted chat transcript.
class ChatHistoryMessage {
  const ChatHistoryMessage({
    required this.role,
    required this.content,
    required this.createdAt,
  });

  final String role;
  final String content;
  final DateTime createdAt;

  Map<String, Object?> toJson() => {
        'role': role,
        'content': content,
        'created_at': createdAt.toUtc().toIso8601String(),
      };

  static ChatHistoryMessage? fromJson(Object? value) {
    if (value is! Map) return null;
    final role = value['role'];
    final content = value['content'];
    final createdAt = value['created_at'];
    if (role is! String || content is! String) return null;
    return ChatHistoryMessage(
      role: role,
      content: content,
      createdAt: createdAt is String
          ? DateTime.tryParse(createdAt)?.toUtc() ??
              DateTime.fromMillisecondsSinceEpoch(0, isUtc: true)
          : DateTime.fromMillisecondsSinceEpoch(0, isUtc: true),
    );
  }
}

/// Stores chat transcripts in one JSON file in the app documents directory.
///
/// Each backend URI and conversation role gets its own entry, identified by a
/// SHA-256 digest so the URI is not exposed in the JSON document or file name.
class ChatHistoryStore {
  ChatHistoryStore({
    required Uri backendUrl,
    required String role,
    Directory? documentsDirectory,
  })  : _identity = _identityFor(backendUrl, role),
        _documentsDirectory = documentsDirectory == null
            ? getApplicationDocumentsDirectory
            : (() async => documentsDirectory);

  static const int maxMessages = 200;
  static const String _fileName = 'coco_chat_history.json';
  static Future<void> _fileQueue = Future<void>.value();
  static int _clearRevision = 0;

  /// Changes synchronously when deletion starts, invalidating pending replies.
  static int get clearRevision => _clearRevision;

  final String _identity;
  final Future<Directory> Function() _documentsDirectory;

  static String _identityFor(Uri backendUrl, String role) {
    if (!['http', 'https'].contains(backendUrl.scheme) ||
        backendUrl.host.isEmpty ||
        backendUrl.userInfo.isNotEmpty ||
        backendUrl.hasQuery ||
        backendUrl.hasFragment) {
      throw ArgumentError('backendUrl must be an HTTP(S) URI without '
          'credentials, a query or a fragment.');
    }
    if (role.trim().isEmpty) {
      throw ArgumentError.value(role, 'role', 'must not be empty');
    }
    return sha256
        .convert(utf8.encode('${backendUrl.toString()}\u0000$role'))
        .toString();
  }

  /// Loads this backend-and-role transcript in chronological order.
  Future<List<ChatHistoryMessage>> load() => _serializeFileAccess(() async {
        final file = await _historyFile();
        final document = await _readDocument(file);
        final histories = document['histories'] as Map<String, Object?>;
        final stored = _decodeMessages(histories[_identity]);
        if (stored.length > maxMessages) {
          stored.removeRange(0, stored.length - maxMessages);
          histories[_identity] = stored.map((item) => item.toJson()).toList();
          await _writeDocument(file, document);
        }
        return List<ChatHistoryMessage>.unmodifiable(stored);
      });

  /// Appends a message and drops the oldest entries beyond [maxMessages].
  Future<void> addMessage({
    required String role,
    required String content,
    DateTime? createdAt,
  }) async {
    final message = ChatHistoryMessage(
      role: role,
      content: content,
      createdAt: (createdAt ?? DateTime.now()).toUtc(),
    );
    await _serializeFileAccess(() async {
      final file = await _historyFile();
      final document = await _readDocument(file);
      final histories = document['histories'] as Map<String, Object?>;
      final stored = _decodeMessages(histories[_identity]);
      stored.add(message);
      if (stored.length > maxMessages) {
        stored.removeRange(0, stored.length - maxMessages);
      }
      histories[_identity] = stored.map((item) => item.toJson()).toList();
      await _writeDocument(file, document);
    });
  }

  Future<File> _historyFile() async {
    final directory = await _documentsDirectory();
    return File('${directory.path}${Platform.pathSeparator}$_fileName');
  }

  /// Clears every backend and role in this store's documents directory.
  Future<void> clearAll() => _clearDirectory(_documentsDirectory);

  /// Also permits clearing saved history before a connection is configured.
  static Future<void> clearDeviceHistory() =>
      _clearDirectory(getApplicationDocumentsDirectory);

  static Future<void> _clearDirectory(
    Future<Directory> Function() documentsDirectory,
  ) {
    _clearRevision++;
    return _serializeFileAccess(() async {
      final directory = await documentsDirectory();
      final file = File('${directory.path}${Platform.pathSeparator}$_fileName');
      for (final candidate in [file, File('${file.path}.tmp')]) {
        if (await candidate.exists()) await candidate.delete();
      }
    });
  }

  Future<Map<String, Object?>> _readDocument(File file) async {
    if (!await file.exists()) {
      return {'version': 1, 'histories': <String, Object?>{}};
    }
    try {
      final decoded = jsonDecode(await file.readAsString());
      if (decoded is Map && decoded['histories'] is Map) {
        final histories = <String, Object?>{};
        (decoded['histories'] as Map).forEach((key, value) {
          if (key is String && value is List) histories[key] = value;
        });
        return {'version': 1, 'histories': histories};
      }
    } on FormatException {
      // A damaged transcript should not prevent a new conversation from being
      // stored. The next write replaces the invalid JSON with a valid file.
    }
    return {'version': 1, 'histories': <String, Object?>{}};
  }

  List<ChatHistoryMessage> _decodeMessages(Object? value) {
    if (value is! List) return [];
    return value
        .map(ChatHistoryMessage.fromJson)
        .whereType<ChatHistoryMessage>()
        .toList();
  }

  Future<void> _writeDocument(
    File file,
    Map<String, Object?> document,
  ) async {
    await file.parent.create(recursive: true);
    // Replace the complete file only after the new JSON has been flushed.
    final temporary = File('${file.path}.tmp');
    await temporary.writeAsString(jsonEncode(document), flush: true);
    await temporary.rename(file.path);
  }

  static Future<T> _serializeFileAccess<T>(
    Future<T> Function() operation,
  ) {
    final next = _fileQueue.then<T>(
      (_) => operation(),
      onError: (Object _, StackTrace __) => operation(),
    );
    _fileQueue = next.then<void>(
      (_) {},
      onError: (Object _, StackTrace __) {},
    );
    return next;
  }
}

