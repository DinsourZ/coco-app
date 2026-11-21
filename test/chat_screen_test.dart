import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:coco_app/api.dart';
import 'package:coco_app/history_store.dart';
import 'package:coco_app/main.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  late Directory documents;

  setUp(() async {
    documents = await Directory.systemTemp.createTemp('coco-chat-test-');
  });

  tearDown(() async {
    await documents.delete(recursive: true);
  });

  testWidgets('loads saved history when the Chat screen starts',
      (tester) async {
    final historyStore = ChatHistoryStore(
      backendUrl: Uri.https('history.example', '/api'),
      role: 'test-user',
      documentsDirectory: documents,
    );
    await tester.runAsync(() async {
      await historyStore.addMessage(role: 'user', content: 'Saved question');
      await historyStore.addMessage(role: 'assistant', content: 'Saved answer');
    });

    final reopened = ChatHistoryStore(
      backendUrl: Uri.https('history.example', '/api'),
      role: 'test-user',
      documentsDirectory: documents,
    );

    await tester
        .pumpWidget(MaterialApp(home: ChatScreen(historyStore: reopened)));
    await _readHistory(tester, reopened);
    await tester.pumpAndSettle();

    expect(find.text('You: Saved question'), findsOneWidget);
    expect(find.text('CoCo: Saved answer'), findsOneWidget);
  });

  testWidgets('mock mode is the default and makes no HTTP requests',
      (tester) async {
    var requests = 0;
    final client = MockClient((_) async {
      requests++;
      return http.Response('{}', 200);
    });
    final api = CoCoApi(
      baseUrl: Uri.https('server.invalid', ''),
      token: 'test-only-memory-token',
      client: client,
    );
    final historyStore = ChatHistoryStore(
      backendUrl: api.baseUrl,
      role: 'test-user',
      documentsDirectory: documents,
    );
    addTearDown(() async {
      await api.close();
      client.close();
    });
    await tester.pumpWidget(CoCoApp(api: api, historyStore: historyStore));
    await tester.enterText(find.byType(TextField), 'Hello');
    await tester.tap(find.text('Send'));
    final history = await _readHistory(tester, historyStore, count: 2);
    await tester.pumpAndSettle();

    expect(find.text('You: Hello'), findsOneWidget);
    expect(find.text('CoCo: This is a mock reply.'), findsOneWidget);
    expect(requests, 0);
    expect(history.map((message) => message.content), [
      'Hello',
      'This is a mock reply.',
    ]);
  });

  testWidgets('real mode uses the injected API and a unique request id',
      (tester) async {
    final bodies = <Map<String, dynamic>>[];
    final client = MockClient((request) async {
      if (request.method == 'GET' && request.url.path == '/api/approvals') {
        return http.Response('[]', 200);
      }
      bodies.add(jsonDecode(request.body) as Map<String, dynamic>);
      return http.Response('{"message":"Real reply"}', 200);
    });
    final api = CoCoApi(
      baseUrl: Uri.https('server.invalid', ''),
      token: 'test-only-memory-token',
      client: client,
    );
    final historyStore = ChatHistoryStore(
      backendUrl: api.baseUrl,
      role: 'test-user',
      documentsDirectory: documents,
    );
    addTearDown(() async {
      await api.close();
      client.close();
    });
    await tester.pumpWidget(
      CoCoApp(useMock: false, api: api, historyStore: historyStore),
    );
    for (final message in ['First', 'Second']) {
      await tester.enterText(find.byType(TextField), message);
      await tester.tap(find.text('Send'));
      await _readHistory(tester, historyStore,
          count: message == 'First' ? 2 : 4);
      await tester.pumpAndSettle();
    }

    expect(bodies.map((body) => body['message']), ['First', 'Second']);
    expect(bodies.map((body) => body['request_id']).toSet(), hasLength(2));
    expect(find.text('CoCo: Real reply'), findsNWidgets(2));
    expect(find.text('CoCo: This is a mock reply.'), findsNothing);
    final history = await _readHistory(tester, historyStore, count: 4);
    expect(history.map((message) => message.content), [
      'First',
      'Real reply',
      'Second',
      'Real reply',
    ]);
    expect(bodies.every((body) => body.keys.toSet().length == 2), isTrue);
    expect(bodies.every((body) => !body.containsKey('history')), isTrue);
  });

  testWidgets('waits for startup history before appending a new conversation',
      (tester) async {
    final loaded = Completer<List<ChatHistoryMessage>>();
    final store = _MemoryHistoryStore(loadResult: loaded.future);
    await tester.pumpWidget(MaterialApp(home: ChatScreen(historyStore: store)));
    await tester.enterText(find.byType(TextField), 'New question');
    await tester.tap(find.text('Send'));
    await tester.pump();
    expect(store.messages, isEmpty);

    loaded.complete([
      ChatHistoryMessage(
        role: 'assistant',
        content: 'Saved reply',
        createdAt: DateTime.utc(2026),
      ),
    ]);
    await tester.pumpAndSettle();

    expect(find.text('CoCo: Saved reply'), findsOneWidget);
    expect(find.text('You: New question'), findsOneWidget);
    expect(find.text('CoCo: This is a mock reply.'), findsOneWidget);
    expect(store.messages.map((message) => message.content),
        ['New question', 'This is a mock reply.']);
  });

  testWidgets('ignores a previous identity loading after the identity changes',
      (tester) async {
    final loaded = Completer<List<ChatHistoryMessage>>();
    final first = _MemoryHistoryStore(loadResult: loaded.future);
    final second = _MemoryHistoryStore();
    await tester.pumpWidget(MaterialApp(home: ChatScreen(historyStore: first)));
    await tester.enterText(find.byType(TextField), 'Old draft');
    await tester.tap(find.text('Send'));
    await tester.pump();
    await tester
        .pumpWidget(MaterialApp(home: ChatScreen(historyStore: second)));

    loaded.complete([
      ChatHistoryMessage(
        role: 'user',
        content: 'Private saved message',
        createdAt: DateTime.utc(2026),
      ),
    ]);
    await tester.pumpAndSettle();

    expect(find.textContaining('Private saved message'), findsNothing);
    expect(find.textContaining('Old draft'), findsNothing);
    expect(first.messages, isEmpty);
    expect(second.messages, isEmpty);
    await tester.enterText(find.byType(TextField), 'New identity');
    await tester.tap(find.text('Send'));
    await tester.pumpAndSettle();
    expect(second.messages.first.content, 'New identity');
  });

  testWidgets('keeps a pending reply in its original identity', (tester) async {
    final response = Completer<http.Response>();
    final requested = Completer<void>();
    final client = MockClient((_) {
      requested.complete();
      return response.future;
    });
    final api = CoCoApi(
      baseUrl: Uri.https('server.invalid', ''),
      token: 'test-only-memory-token',
      client: client,
    );
    addTearDown(() async {
      await api.close();
      client.close();
    });
    final first = _MemoryHistoryStore();
    final second = _MemoryHistoryStore();
    await tester.pumpWidget(MaterialApp(
      home: ChatScreen(useMock: false, api: api, historyStore: first),
    ));
    await tester.enterText(find.byType(TextField), 'Private question');
    await tester.tap(find.text('Send'));
    await tester.pump();
    expect(requested.isCompleted, isTrue);

    await tester.pumpWidget(MaterialApp(
      home: ChatScreen(api: api, historyStore: second, historyRole: 'viewer'),
    ));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'Viewer question');
    await tester.tap(find.text('Send'));
    await tester.pumpAndSettle();
    response.complete(http.Response('{"reply":"Private answer"}', 200));
    await tester.pumpAndSettle();

    expect(find.textContaining('Private'), findsNothing);
    expect(find.text('You: Viewer question'), findsOneWidget);
    expect(first.messages.map((message) => message.content),
        ['Private question', 'Private answer']);
    expect(second.messages.map((message) => message.content),
        ['Viewer question', 'This is a mock reply.']);
  });

  testWidgets('persists an in-flight reply after leaving Chat', (tester) async {
    final response = Completer<http.Response>();
    final client = MockClient((_) => response.future);
    final api = CoCoApi(
      baseUrl: Uri.https('server.invalid', ''),
      token: 'test-only-memory-token',
      client: client,
    );
    addTearDown(() async {
      await api.close();
      client.close();
    });
    final store = _MemoryHistoryStore();
    await tester.pumpWidget(MaterialApp(
      home: ChatScreen(useMock: false, api: api, historyStore: store),
    ));
    await tester.enterText(find.byType(TextField), 'Question before leaving');
    await tester.tap(find.text('Send'));
    await tester.pump();
    await tester.pumpWidget(const SizedBox.shrink());
    response.complete(http.Response('{"reply":"Answer after leaving"}', 200));
    await tester.pumpAndSettle();

    expect(store.messages.map((message) => message.content),
        ['Question before leaving', 'Answer after leaving']);
    expect(tester.takeException(), isNull);
  });

  testWidgets('local IO failures do not interrupt Chat', (tester) async {
    final store = _MemoryHistoryStore(failIO: true);
    await tester.pumpWidget(MaterialApp(home: ChatScreen(historyStore: store)));
    await tester.enterText(find.byType(TextField), 'Still available');
    await tester.tap(find.text('Send'));
    await tester.pumpAndSettle();

    expect(find.text('You: Still available'), findsOneWidget);
    expect(find.text('CoCo: This is a mock reply.'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}

Future<List<ChatHistoryMessage>> _readHistory(
  WidgetTester tester,
  ChatHistoryStore store, {
  int count = 0,
}) async {
  return (await tester.runAsync(() async {
    final deadline = DateTime.now().add(const Duration(seconds: 5));
    while (true) {
      List<ChatHistoryMessage>? messages;
      Object? error;
      store.load().then((value) => messages = value,
          onError: (Object value) => error = value);
      // File IO runs on the real clock, while the screen's continuations run
      // on the test clock. Let both advance until the serialized read finishes.
      while (messages == null && error == null) {
        if (DateTime.now().isAfter(deadline)) {
          throw TimeoutException('History read did not complete.');
        }
        await tester.pump();
        await Future<void>.delayed(const Duration(milliseconds: 1));
      }
      if (error != null) throw error!;
      if (messages!.length >= count) return messages!;
      if (DateTime.now().isAfter(deadline)) {
        throw TimeoutException('Expected $count persisted messages.');
      }
      await Future<void>.delayed(const Duration(milliseconds: 1));
    }
  }))!;
}

class _MemoryHistoryStore extends ChatHistoryStore {
  _MemoryHistoryStore({this.loadResult, this.failIO = false})
      : super(backendUrl: Uri.https('history.invalid', ''), role: 'test-user');

  final Future<List<ChatHistoryMessage>>? loadResult;
  final bool failIO;
  final messages = <ChatHistoryMessage>[];

  @override
  Future<List<ChatHistoryMessage>> load() async {
    if (failIO) throw const FileSystemException('Unavailable');
    if (loadResult != null) return loadResult!;
    return List<ChatHistoryMessage>.of(messages);
  }

  @override
  Future<void> addMessage({
    required String role,
    required String content,
    DateTime? createdAt,
  }) async {
    if (failIO) throw const FileSystemException('Unavailable');
    messages.add(ChatHistoryMessage(
      role: role,
      content: content,
      createdAt: createdAt ?? DateTime.utc(2026),
    ));
  }
}

