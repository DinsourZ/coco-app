import 'dart:async';
import 'dart:io';

import 'package:coco_app/api.dart';
import 'package:coco_app/history_store.dart';
import 'package:coco_app/main.dart';
import 'package:coco_app/settings_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  testWidgets('starts without a backend or token and protects token input',
      (tester) async {
    await tester.pumpWidget(MaterialApp(
      home: SettingsScreen(onApply: (_) {}, onClearHistory: () async {}),
    ));

    expect(_field(tester, 'backend-url').controller!.text, isEmpty);
    final token = _field(tester, 'role-token');
    expect(token.controller!.text, isEmpty);
    expect(token.obscureText, isTrue);
    expect(token.autocorrect, isFalse);
    expect(token.enableSuggestions, isFalse);
    expect(token.enableIMEPersonalizedLearning, isFalse);
    expect(token.autofillHints, isEmpty);
    expect(token.restorationId, isNull);
    expect(tester.widget<SwitchListTile>(_key('mock-mode')).value, isTrue);
  });

  testWidgets('live mode validates the backend and selected role token',
      (tester) async {
    final applied = <RuntimeSettings>[];
    await tester.pumpWidget(MaterialApp(
      home: SettingsScreen(
        initialUseMock: false,
        onApply: applied.add,
        onClearHistory: () async {},
      ),
    ));
    await _tap(tester, 'apply-settings');
    expect(find.text('Enter a backend URL for live mode.'), findsOneWidget);
    expect(find.text('Enter the token for the selected role.'), findsOneWidget);
    expect(applied, isEmpty);

    for (final url in [
      'not a URL',
      'file:///local',
      'https://name:secret@server.invalid',
      'https://server.invalid?token=secret',
      'https://server.invalid#secret',
    ]) {
      await tester.enterText(_key('backend-url'), url);
      await _tap(tester, 'apply-settings');
      expect(
        find.text(
            'Use an HTTP(S) URL without credentials, a query, or a fragment.'),
        findsOneWidget,
      );
      expect(applied, isEmpty);
    }

    await tester.enterText(
        _key('backend-url'), 'https://server.invalid/gateway');
    _field(tester, 'role-token').controller!.text = 'session-token\nextra';
    await _tap(tester, 'apply-settings');
    expect(find.text('The role token must be on one line.'), findsOneWidget);
    expect(applied, isEmpty);
    await tester.enterText(_key('role-token'), 'session-token');
    await _tap(tester, 'apply-settings');
    expect(
        applied.single.backendUrl, Uri.parse('https://server.invalid/gateway'));
    expect(applied.single.token, 'session-token');
    expect(applied.single.useMock, isFalse);
  });

  testWidgets('role tokens remain separate in memory and reset with the screen',
      (tester) async {
    final applied = <RuntimeSettings>[];
    Widget screen() => MaterialApp(
          home: SettingsScreen(
            onApply: applied.add,
            onClearHistory: () async {},
          ),
        );
    await tester.pumpWidget(screen());
    for (final role in AppRole.values) {
      await _selectRole(tester, role);
      expect(_field(tester, 'role-token').controller!.text, isEmpty);
      await tester.enterText(_key('role-token'), '${role.name}-session-token');
      await _tap(tester, 'apply-settings');
    }
    for (final role in AppRole.values) {
      await _selectRole(tester, role);
      expect(_field(tester, 'role-token').controller!.text,
          '${role.name}-session-token');
    }
    expect(applied.map((settings) => settings.role), AppRole.values);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pumpWidget(screen());
    for (final role in AppRole.values) {
      await _selectRole(tester, role);
      expect(_field(tester, 'role-token').controller!.text, isEmpty);
    }
  });

  testWidgets(
      'clearing history requires confirmation and supports cancellation',
      (tester) async {
    var clears = 0;
    await tester.pumpWidget(MaterialApp(
      home: SettingsScreen(
        onApply: (_) {},
        onClearHistory: () async => clears++,
      ),
    ));
    await _tap(tester, 'clear-history');
    expect(find.text('Clear chat history?'), findsOneWidget);
    expect(clears, 0);
    await _tap(tester, 'cancel-clear-history');
    expect(clears, 0);
    await _tap(tester, 'clear-history');
    await _tap(tester, 'confirm-clear-history');
    expect(clears, 1);
    expect(find.text('Chat history cleared.'), findsOneWidget);
  });

  testWidgets('settings failures never display or log raw errors',
      (tester) async {
    const secret = 'private-session-token';
    final logs = <String>[];
    final originalDebugPrint = debugPrint;
    debugPrint = (message, {wrapWidth}) {
      if (message != null) logs.add(message);
    };
    try {
      await tester.pumpWidget(MaterialApp(
        home: SettingsScreen(
          onApply: (_) => throw StateError(secret),
          onClearHistory: () async => throw StateError(secret),
        ),
      ));
      await tester.enterText(_key('role-token'), secret);
      expect(_field(tester, 'role-token').controller.toString(),
          isNot(contains(secret)));
      await _tap(tester, 'apply-settings');
      expect(find.text('Unable to apply settings.'), findsOneWidget);
      await _tap(tester, 'clear-history');
      await _tap(tester, 'confirm-clear-history');
      expect(find.text('Unable to clear chat history. Try again.'),
          findsOneWidget);
      expect(
        find.byWidgetPredicate((widget) =>
            widget is Text && (widget.data?.contains(secret) ?? false)),
        findsNothing,
      );
      expect(logs.join(), isNot(contains(secret)));
      expect(tester.takeException(), isNull);
    } finally {
      debugPrint = originalDebugPrint;
    }
  });

  group('Settings tab integration', () {
    late Directory documents;

    setUp(() async {
      documents = await Directory.systemTemp.createTemp('coco-settings-test-');
    });

    tearDown(() async => documents.delete(recursive: true));

    testWidgets('applies live roles and mock mode without persisting tokens',
        (tester) async {
      final requests = <http.Request>[];
      final clients = <http.Client>[];
      final apis = <CoCoApi>[];
      final store = ChatHistoryStore(
        backendUrl: Uri.https('server.invalid', '/gateway'),
        role: 'console',
        documentsDirectory: documents,
      );
      CoCoApi createApi({required Uri baseUrl, required String token}) {
        final client = MockClient((request) async {
          requests.add(request);
          return http.Response(
            request.method == 'GET' ? '[]' : '{"reply":"Live reply"}',
            200,
          );
        });
        clients.add(client);
        final api = CoCoApi(baseUrl: baseUrl, token: token, client: client);
        apis.add(api);
        return api;
      }

      addTearDown(() {
        for (final client in clients) {
          client.close();
        }
      });
      await tester.pumpWidget(CoCoApp(
        apiFactory: createApi,
        historyStore: store,
      ));
      await _tap(tester, 'settings-tab');
      await tester.enterText(
          _key('backend-url'), 'https://server.invalid/gateway');
      await tester.enterText(_key('role-token'), 'console-session-token');
      await _tap(tester, 'mock-mode');
      await _tap(tester, 'apply-settings');
      expect(apis, hasLength(1));
      expect(requests.single.headers['Authorization'],
          'Bearer console-session-token');

      await _tap(tester, 'chat-tab');
      await tester.enterText(find.byType(TextField), 'Hello live server');
      await tester.tap(find.text('Send'));
      await _readHistory(tester, store, count: 2);
      await tester.pumpAndSettle();
      expect(find.text('CoCo: Live reply'), findsOneWidget);
      await _tap(tester, 'settings-tab');
      await _selectRole(tester, AppRole.audit);
      await tester.enterText(_key('role-token'), 'audit-session-token');
      await _tap(tester, 'apply-settings');
      expect(apis, hasLength(2));
      expect(
          requests.last.headers['Authorization'], 'Bearer audit-session-token');
      expect(
          tester
              .widget<ChatScreen>(find.byType(ChatScreen, skipOffstage: false))
              .historyRole,
          'audit');
      await expectLater(
        apis.first.postChat({'message': 'retired', 'request_id': 'retired'}),
        throwsStateError,
      );

      for (final request in requests) {
        expect(request.url.userInfo, isEmpty);
        expect(request.url.hasQuery, isFalse);
        expect(request.url.hasFragment, isFalse);
        expect(request.url.toString(), isNot(contains('session-token')));
        expect(request.body, isNot(contains('session-token')));
      }
      final persisted = await tester.runAsync(() async =>
          File('${documents.path}/coco_chat_history.json').readAsString());
      expect(persisted, isNot(contains('console-session-token')));
      expect(persisted, isNot(contains('audit-session-token')));

      await _tap(tester, 'mock-mode');
      await _tap(tester, 'apply-settings');
      final requestCount = requests.length;
      for (final tab in ['devices-tab', 'pairing-tab', 'approvals-tab']) {
        await _tap(tester, tab);
      }
      await _tap(tester, 'chat-tab');
      await tester.enterText(find.byType(TextField), 'Hello mock');
      await tester.tap(find.text('Send'));
      await _readHistory(tester, store, count: 4);
      await tester.pumpAndSettle();
      expect(find.text('CoCo: This is a mock reply.'), findsOneWidget);
      expect(requests, hasLength(requestCount));
      await expectLater(
        apis.last.postChat({'message': 'retired', 'request_id': 'retired'}),
        throwsStateError,
      );
      await _tap(tester, 'settings-tab');
      expect(
          _field(tester, 'role-token').controller!.text, 'audit-session-token');

      await _tap(tester, 'mock-mode');
      await _tap(tester, 'apply-settings');
      await _readHistory(tester, store, count: 4);
      final lastApi = apis.last;
      await tester.pumpWidget(const SizedBox.shrink());
      await expectLater(
        lastApi.postChat({'message': 'retired', 'request_id': 'retired'}),
        throwsStateError,
      );
    });

    testWidgets('confirmed deletion clears chat and discards a pending reply',
        (tester) async {
      final response = Completer<http.Response>();
      final store = ChatHistoryStore(
        backendUrl: Uri.https('server.invalid', ''),
        role: 'console',
        documentsDirectory: documents,
      );
      final otherRole = ChatHistoryStore(
        backendUrl: Uri.https('server.invalid', ''),
        role: 'audit',
        documentsDirectory: documents,
      );
      await tester.runAsync(() =>
          otherRole.addMessage(role: 'user', content: 'Another role history'));
      final client = MockClient((request) async => request.method == 'GET'
          ? http.Response('[]', 200)
          : await response.future);
      final api = CoCoApi(
        baseUrl: Uri.https('server.invalid', ''),
        token: 'console-session-token',
        client: client,
      );
      addTearDown(() async {
        await api.close();
        client.close();
      });
      await tester.pumpWidget(CoCoApp(
        useMock: false,
        api: api,
        historyStore: store,
      ));
      await tester.enterText(find.byType(TextField), 'Pending question');
      await tester.tap(find.text('Send'));
      await _readHistory(tester, store, count: 1);
      await tester.pumpAndSettle();
      await _tap(tester, 'settings-tab');
      await _tap(tester, 'clear-history');
      await _tap(tester, 'cancel-clear-history');
      expect(await _readHistory(tester, store), hasLength(1));
      await _tap(tester, 'clear-history');
      await _tap(tester, 'confirm-clear-history');
      expect(await _readHistory(tester, store), isEmpty);
      await tester.pumpAndSettle();
      expect(find.text('Chat history cleared.'), findsOneWidget);

      response.complete(http.Response('{"reply":"Late private reply"}', 200));
      await tester.pumpAndSettle();
      expect(await _readHistory(tester, store), isEmpty);
      expect(await _readHistory(tester, otherRole), isEmpty);
      await _tap(tester, 'chat-tab');
      expect(find.textContaining('Pending question'), findsNothing);
      expect(find.textContaining('Late private reply'), findsNothing);
      expect(
          tester.widget<ElevatedButton>(find.byType(ElevatedButton)).onPressed,
          isNotNull);
      expect(tester.takeException(), isNull);
    });
  });
}

Finder _key(String key) => find.byKey(ValueKey(key));

TextField _field(WidgetTester tester, String key) => tester.widget<TextField>(
      find.descendant(of: _key(key), matching: find.byType(TextField)),
    );

Future<void> _tap(WidgetTester tester, String key) async {
  await tester.ensureVisible(_key(key));
  await tester.pumpAndSettle();
  await tester.tap(_key(key));
  await tester.pumpAndSettle();
}

Future<void> _selectRole(WidgetTester tester, AppRole role) async {
  await _tap(tester, 'settings-role');
  await tester.tap(find.text(role.name).last);
  await tester.pumpAndSettle();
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

