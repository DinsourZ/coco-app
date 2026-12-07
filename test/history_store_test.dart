import 'dart:convert';
import 'dart:io';

import 'package:coco_app/history_store.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  late Directory documents;

  setUp(() async {
    documents = await Directory.systemTemp.createTemp('coco-history-test-');
  });

  tearDown(() async {
    await documents.delete(recursive: true);
  });

  test('keeps at most 200 messages and drops the oldest first', () async {
    final store = ChatHistoryStore(
      backendUrl: Uri.https('history.example', '/gateway'),
      role: 'user',
      documentsDirectory: documents,
    );

    for (var index = 0; index < 205; index++) {
      await store.addMessage(role: 'user', content: 'message-$index');
    }

    final messages = await store.load();
    expect(messages, hasLength(ChatHistoryStore.maxMessages));
    expect(messages.first.content, 'message-5');
    expect(messages.last.content, 'message-204');

    final reopened = ChatHistoryStore(
      backendUrl: Uri.https('history.example', '/gateway'),
      role: 'user',
      documentsDirectory: documents,
    );
    expect((await reopened.load()).map((message) => message.content),
        messages.map((message) => message.content));
  });

  test('isolates histories by backend URL and role in one JSON file', () async {
    final first = ChatHistoryStore(
      backendUrl: Uri.https('one.example', '/api'),
      role: 'operator',
      documentsDirectory: documents,
    );
    final sameIdentity = ChatHistoryStore(
      backendUrl: Uri.https('one.example', '/api'),
      role: 'operator',
      documentsDirectory: documents,
    );
    final differentRole = ChatHistoryStore(
      backendUrl: Uri.https('one.example', '/api'),
      role: 'viewer',
      documentsDirectory: documents,
    );
    final differentBackend = ChatHistoryStore(
      backendUrl: Uri.https('two.example', '/api'),
      role: 'operator',
      documentsDirectory: documents,
    );
    final differentPath = ChatHistoryStore(
      backendUrl: Uri.https('one.example', '/other-gateway'),
      role: 'operator',
      documentsDirectory: documents,
    );
    await first.addMessage(role: 'user', content: 'private to this identity');

    expect(
        (await sameIdentity.load()).single.content, 'private to this identity');
    expect(await differentRole.load(), isEmpty);
    expect(await differentBackend.load(), isEmpty);
    expect(await differentPath.load(), isEmpty);

    await differentRole.addMessage(role: 'assistant', content: 'viewer reply');
    await differentBackend.addMessage(role: 'user', content: 'other backend');
    await differentPath.addMessage(role: 'user', content: 'other gateway');
    expect((await first.load()).single.content, 'private to this identity');
    expect((await differentRole.load()).single.content, 'viewer reply');
    expect((await differentBackend.load()).single.content, 'other backend');
    expect((await differentPath.load()).single.content, 'other gateway');

    final files =
        await documents.list().where((entry) => entry is File).toList();
    expect(files, hasLength(1));
    final persisted = jsonDecode(await (files.single as File).readAsString());
    expect(jsonEncode(persisted), isNot(contains('one.example')));
    expect(persisted['histories'], hasLength(4));
  });

  test('a new identity starts empty without creating a file', () async {
    final store = ChatHistoryStore(
      backendUrl: Uri.https('history.example', ''),
      role: 'operator',
      documentsDirectory: documents,
    );

    expect(await store.load(), isEmpty);
    expect(await documents.list().toList(), isEmpty);
  });

  test('clearAll deletes every identity after already queued writes', () async {
    final first = ChatHistoryStore(
      backendUrl: Uri.https('one.example', ''),
      role: 'console',
      documentsDirectory: documents,
    );
    final second = ChatHistoryStore(
      backendUrl: Uri.https('two.example', ''),
      role: 'audit',
      documentsDirectory: documents,
    );
    final revision = ChatHistoryStore.clearRevision;
    final pendingWrite = first.addMessage(role: 'user', content: 'queued');
    final otherWrite =
        second.addMessage(role: 'user', content: 'other identity');
    final clearing = first.clearAll();
    expect(ChatHistoryStore.clearRevision, greaterThan(revision));
    await Future.wait([pendingWrite, otherWrite, clearing]);

    expect(await documents.list().toList(), isEmpty);
    expect(await first.load(), isEmpty);
    expect(await second.load(), isEmpty);
    await first.clearAll();
    expect(await documents.list().toList(), isEmpty);
    await second.addMessage(role: 'user', content: 'new conversation');
    expect((await second.load()).single.content, 'new conversation');
  });

  test('round trips message roles, Unicode, newlines and UTC timestamps',
      () async {
    final backendUrl = Uri.https('history.example', '');
    final createdAt = DateTime.parse('2026-11-21T10:00:00+02:00');
    final store = ChatHistoryStore(
      backendUrl: backendUrl,
      role: 'operator',
      documentsDirectory: documents,
    );
    await store.addMessage(
      role: 'assistant',
      content: 'Hello 👋\n"quoted" \\ text',
      createdAt: createdAt,
    );

    final reopened = ChatHistoryStore(
      backendUrl: backendUrl,
      role: 'operator',
      documentsDirectory: documents,
    );
    final messages = await reopened.load();
    expect(messages.single.role, 'assistant');
    expect(messages.single.content, 'Hello 👋\n"quoted" \\ text');
    expect(messages.single.createdAt, createdAt.toUtc());
    expect(messages.single.createdAt.isUtc, isTrue);
    expect(() => messages.clear(), throwsUnsupportedError);
  });

  test('serializes concurrent writers and reloads changes from other stores',
      () async {
    ChatHistoryStore createStore(String role) => ChatHistoryStore(
          backendUrl: Uri.https('history.example', ''),
          role: role,
          documentsDirectory: documents,
        );
    final first = createStore('operator');
    final second = createStore('operator');
    final other = createStore('viewer');
    expect(await first.load(), isEmpty);
    expect(await second.load(), isEmpty);

    await Future.wait([
      for (var index = 0; index < 210; index++)
        (index.isEven ? first : second)
            .addMessage(role: 'user', content: 'message-$index'),
      other.addMessage(role: 'user', content: 'viewer message'),
    ]);

    for (final store in [first, second, createStore('operator')]) {
      final messages = await store.load();
      expect(messages.map((message) => message.content),
          List.generate(200, (index) => 'message-${index + 10}'));
    }
    expect((await other.load()).single.content, 'viewer message');
  });

  test('trims oversized histories when loading and ignores invalid entries',
      () async {
    final store = ChatHistoryStore(
      backendUrl: Uri.https('history.example', ''),
      role: 'operator',
      documentsDirectory: documents,
    );
    await store.addMessage(role: 'user', content: 'seed');
    final file = (await documents.list().toList()).single as File;
    final document = jsonDecode(await file.readAsString());
    final histories = document['histories'] as Map<String, dynamic>;
    histories[histories.keys.single] = [
      null,
      {'role': 'user', 'content': 42},
      for (var index = 0; index < 205; index++)
        {'role': 'user', 'content': 'message-$index'},
    ];
    await file.writeAsString(jsonEncode(document));

    final messages = await store.load();
    expect(messages, hasLength(200));
    expect(messages.first.content, 'message-5');
    expect(messages.last.content, 'message-204');
    final persisted = jsonDecode(await file.readAsString());
    expect((persisted['histories'] as Map).values.single, hasLength(200));
  });

  test('recovers from missing or malformed JSON on the next write', () async {
    final store = ChatHistoryStore(
      backendUrl: Uri.https('history.example', ''),
      role: 'operator',
      documentsDirectory: documents,
    );
    await store.addMessage(role: 'user', content: 'seed');
    final file = (await documents.list().toList()).single as File;

    for (final invalid in ['', '{truncated', '[]', '{"histories":null}']) {
      await file.writeAsString(invalid);
      expect(await store.load(), isEmpty);
      await store.addMessage(role: 'assistant', content: 'recovered');
      expect((await store.load()).single.content, 'recovered');
      expect(jsonDecode(await file.readAsString())['version'], 1);
    }
  });

  test('an IO failure does not poison later operations', () async {
    final blocked = File('${documents.path}/blocked');
    await blocked.writeAsString('not a directory');
    final store = ChatHistoryStore(
      backendUrl: Uri.https('history.example', ''),
      role: 'operator',
      documentsDirectory: Directory(blocked.path),
    );

    await expectLater(store.addMessage(role: 'user', content: 'failed'),
        throwsA(isA<FileSystemException>()));
    await blocked.delete();
    await store.addMessage(role: 'user', content: 'retry');
    expect((await store.load()).single.content, 'retry');
  });

  test('requires a runtime backend URI without credentials and a role', () {
    for (final backendUrl in [
      Uri(),
      Uri.parse('file:///local'),
      Uri.https('name:secret@history.example', ''),
      Uri.https('history.example', '', {'token': 'secret'}),
      Uri.https('history.example', '').replace(fragment: 'secret'),
    ]) {
      expect(() => ChatHistoryStore(backendUrl: backendUrl, role: 'operator'),
          throwsArgumentError);
    }
    expect(
        () => ChatHistoryStore(
              backendUrl: Uri.https('history.example', ''),
              role: ' ',
            ),
        throwsArgumentError);
  });
}

