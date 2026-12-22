import 'dart:async';

import 'package:amar_poribar/data/api/api_exception.dart';
import 'package:amar_poribar/data/api/api_transport.dart';
import 'package:amar_poribar/data/api/comms_api.dart';
import 'package:amar_poribar/data/database/database.dart';
import 'package:amar_poribar/data/realtime/frames.dart';
import 'package:amar_poribar/features/chat/data/chat_repository.dart';
import 'package:amar_poribar/features/chat/data/local_chat_repository.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const me = 'u-me';
const fam = 'f1';

/// A chat server stand-in for `POST /v1/conversations/:id/messages`: stores each client id once
/// (`409` for a repeat, like the unique index on `client_id`), records the order of requests,
/// and can be offline, lose its reply after storing, or refuse one conversation.
class _Server extends ApiTransport {
  _Server()
      : super(MockClient((_) async => http.Response('', 500)), 'http://x');

  bool online = true;

  /// Store the message but fail the reply (the response is lost on the way back).
  bool loseReply = false;

  /// Conversations that answer 503.
  final Set<String> down = {};

  /// Conversations that refuse with 400.
  final Set<String> refuse = {};

  /// `conv:clientId` of every POST, successful or not, in order.
  final List<String> requests = [];

  /// Stored messages, in arrival order.
  final List<Map<String, dynamic>> stored = [];

  int _seq = 0;

  @override
  Future<dynamic> send(String method, String path, {Object? body}) async {
    final m = RegExp(r'^/v1/conversations/([^/]+)/messages$').firstMatch(path);
    if (method == 'GET' && path == '/v1/families/$fam/conversations') {
      return {'totalUnread': 0, 'items': <Object>[]};
    }
    if (method != 'POST' || m == null) return null;
    final conv = m[1]!;
    final b = body! as Map<String, dynamic>;
    final cid = b['id'] as String;
    requests.add('$conv:$cid');
    if (!online) throw ApiException(0, 'offline', code: 'offline');
    if (down.contains(conv)) throw ApiException(503, 'down');
    if (refuse.contains(conv)) {
      throw ApiException(400, 'bad', code: 'invalid_request');
    }
    if (stored.any((s) => s['clientId'] == cid)) {
      throw ApiException(409, 'exists', code: 'duplicate');
    }
    final msg = {
      'id': 'srv-${++_seq}',
      'conversationId': conv,
      'clientId': cid,
      'senderId': me,
      'kind': 'text',
      'body': b['body'],
      'mediaId': null,
      'meta': <String, dynamic>{},
      'createdAt': DateTime.utc(2026, 11, 9, 12, _seq).toIso8601String(),
      'deletedAt': null,
    };
    stored.add(msg);
    if (loseReply) throw ApiException(0, 'connection reset');
    return msg;
  }
}

/// Records the back-off timers the worker asks for instead of waiting.
class _Timers {
  final List<Duration> delays = [];
  void Function()? _last;

  Timer start(Duration d, void Function() run) {
    delays.add(d);
    _last = run;
    return _NoTimer();
  }

  /// Fires the latest timer as if it ran out.
  void fire() {
    final run = _last;
    _last = null;
    run?.call();
  }
}

class _NoTimer implements Timer {
  @override
  void cancel() {}
  @override
  bool get isActive => true;
  @override
  int get tick => 0;
}

void main() {
  late AppDatabase db;
  late _Server server;
  late _Timers timers;
  late StreamController<RealtimeEvent> events;
  late LocalChatRepository repo;
  var now = DateTime.utc(2026, 11, 9, 11);
  var ids = 0;

  Future<void> seedConversation(String id) => db.into(db.conversations).insert(
        ConversationsCompanion.insert(
          id: id,
          familyId: fam,
          kind: 'group',
          title: 'সবাই',
        ),
      );

  setUp(() async {
    db = AppDatabase.memory();
    server = _Server();
    timers = _Timers();
    events = StreamController<RealtimeEvent>.broadcast(sync: true);
    now = DateTime.utc(2026, 11, 9, 11);
    ids = 0;
    repo = LocalChatRepository(
      db,
      CommsApi(server),
      events: events.stream,
      myUserId: () async => me,
      familyId: fam,
      clock: () => now,
      newId: () => 'client-${++ids}',
      retryTimer: timers.start,
    );
    await seedConversation('c1');
    await seedConversation('c2');
  });

  tearDown(() async {
    repo.dispose();
    await events.close();
    await db.close();
  });

  /// Composes [body] in [conv] a second after the previous one.
  Future<String> compose(String conv, String body) async {
    now = now.add(const Duration(seconds: 1));
    final id = await repo.sendText(conv, body); // wakes the worker
    await repo.outboxIdle;
    return id;
  }

  Future<List<ChatMessage>> messages(String conv) =>
      repo.watchMessages(conv).first;

  test('sendText writes the sending row and the outbox row together', () async {
    server.online = false;
    final id = await compose('c1', 'হ্যালো');
    expect(id, 'client-1');
    final m = (await messages('c1')).single;
    expect(m.id, id);
    expect(m.clientId, id);
    expect(m.receipt, ChatReceipt.sending);
    final row = (await db.select(db.outboxMessages).get()).single;
    expect(row.clientId, id);
    expect(row.conversationId, 'c1');
    expect(row.body, 'হ্যালো');
    expect(row.attempts, 1);
  });

  test('AC-18: the same client id sent twice stores one message', () async {
    // The server stores the message but its reply is lost: the phone retries with the same id.
    server.loseReply = true;
    final cid = await compose('c1', 'একবারই');
    expect(server.stored, hasLength(1));
    expect((await messages('c1')).single.receipt, ChatReceipt.sending);

    server.loseReply = false;
    await repo.flushOutbox();
    expect(server.requests, ['c1:$cid', 'c1:$cid']);
    // 409 for the known client id counts as sent: nothing is queued or stored twice.
    expect(server.stored, hasLength(1));
    expect(await db.select(db.outboxMessages).get(), isEmpty);
    var list = await messages('c1');
    expect(list, hasLength(1));
    expect(list.single.receipt, ChatReceipt.sent);

    // The server copy arrives over the socket: it replaces the local row, still one message.
    events.add(
      RealtimeEvent.parse({'t': 'msg', 'message': server.stored.single})!,
    );
    await repo.settled;
    list = await messages('c1');
    expect(list.map((m) => m.id), ['srv-1']);
    expect(list.single.clientId, cid);
    expect(await repo.watchTotalUnread().first, 0);
  });

  test('409 is treated as success', () async {
    server.stored.add({'clientId': 'client-1'});
    await compose('c1', 'আগেই পৌঁছেছে');
    expect(server.requests, ['c1:client-1']);
    expect(await db.select(db.outboxMessages).get(), isEmpty);
    expect((await messages('c1')).single.receipt, ChatReceipt.sent);
    expect(timers.delays, isEmpty);
  });

  test('offline messages are sent in order after reconnect', () async {
    server.online = false;
    final a = await compose('c1', 'এক');
    final b = await compose('c1', 'দুই');
    final c = await compose('c2', 'তিন');
    final d = await compose('c1', 'চার');
    expect(
      (await messages('c1')).map((m) => m.receipt).toSet(),
      {ChatReceipt.sending},
    );
    server.requests.clear();

    server.online = true;
    await repo.catchUp(); // what every reconnect runs

    // Each conversation in the order it was written.
    final c1 = server.requests.where((r) => r.startsWith('c1:')).toList();
    expect(c1, ['c1:$a', 'c1:$b', 'c1:$d']);
    expect(server.requests, contains('c2:$c'));
    expect(
      server.stored.map((s) => s['body']).where((b) => b != 'তিন'),
      ['এক', 'দুই', 'চার'],
    );
    expect(await db.select(db.outboxMessages).get(), isEmpty);
    final list = await messages('c1');
    expect(list.map((m) => m.body), ['চার', 'দুই', 'এক']);
    expect(list.every((m) => m.receipt == ChatReceipt.sent), isTrue);
    expect(list.every((m) => m.id.startsWith('srv-')), isTrue);
  });

  test('a failing conversation blocks only itself', () async {
    server.down.add('c1');
    final a = await compose('c1', 'আটকে');
    final b = await compose('c1', 'পরেরটা');
    final c = await compose('c2', 'যাবে');

    // c1 stops at its first message; c2 is sent.
    expect(server.requests.where((r) => r == 'c1:$b'), isEmpty);
    expect(server.requests, contains('c1:$a'));
    expect(server.requests, contains('c2:$c'));
    expect((await messages('c2')).single.receipt, ChatReceipt.sent);
    expect(
      (await db.select(db.outboxMessages).get()).map((r) => r.clientId),
      [a, b],
    );
  });

  test('network errors back off 2 s doubling to 60 s, then recover', () async {
    server.online = false;
    await compose('c1', 'অপেক্ষা');
    for (var i = 0; i < 6; i++) {
      timers.fire();
      await repo.outboxIdle; // let the timer's pass finish
    }
    // One failed pass after composing, then one per fired timer: 2, 4, 8, 16, 32, 60, 60.
    expect(timers.delays, hasLength(7));
    expect(timers.delays.first, const Duration(seconds: 2));
    expect(timers.delays[1], const Duration(seconds: 4));
    expect(timers.delays[2], const Duration(seconds: 8));
    expect(timers.delays.last, const Duration(seconds: 60));
    expect(
      timers.delays.every((d) => d <= const Duration(seconds: 60)),
      isTrue,
    );

    server.online = true;
    timers.fire();
    await repo.flushOutbox();
    expect(await db.select(db.outboxMessages).get(), isEmpty);
    expect((await messages('c1')).single.receipt, ChatReceipt.sent);
    final scheduled = timers.delays.length;
    // A successful pass schedules nothing more and resets the back-off.
    server.online = false;
    await compose('c1', 'আবার অফলাইন');
    expect(timers.delays.length, scheduled + 1);
    expect(timers.delays.last, const Duration(seconds: 2));
  });

  test('a refused message is marked failed and "আবার পাঠান" sends it',
      () async {
    server.refuse.add('c1');
    final cid = await compose('c1', 'ফেরত');
    var m = (await messages('c1')).single;
    expect(m.receipt, ChatReceipt.failed);
    expect(m.body, 'ফেরত');
    expect(await db.select(db.outboxMessages).get(), isEmpty);
    // Refused for good: no back-off retry.
    expect(timers.delays, isEmpty);

    server.refuse.clear();
    await repo.retry(cid);
    await repo.flushOutbox();
    expect(server.requests, ['c1:$cid', 'c1:$cid']);
    m = (await messages('c1')).single;
    expect(m.receipt, ChatReceipt.sent);
    expect(m.clientId, cid);
    expect(m.body, 'ফেরত');
    expect(server.stored, hasLength(1));
  });

  test('retry ignores messages that did not fail', () async {
    final cid = await compose('c1', 'ঠিক আছে');
    final before = server.requests.length;
    final id = (await messages('c1')).single.id;
    await repo.retry(id);
    await repo.retry(cid);
    await repo.flushOutbox();
    expect(server.requests.length, before);
  });

  test('deleting a queued message drops it from the queue unsent', () async {
    server.online = false;
    final cid = await compose('c1', 'থাক');
    server.requests.clear();
    await repo.deleteMine(cid);
    server.online = true;
    await repo.flushOutbox();
    expect(server.requests, isEmpty);
    final m = (await messages('c1')).single;
    expect(m.isDeleted, isTrue);
    expect(m.body, isNull);
  });

  test('receipts move my sent messages to read up to the given one', () async {
    await compose('c1', 'এক');
    await compose('c1', 'দুই');
    final list = await messages('c1');
    final older = list.last;
    events.add(
      RealtimeEvent.parse({
        't': 'msg.receipt',
        'conversationId': 'c1',
        'userId': 'u-ammu',
        'upTo': older.id,
      })!,
    );
    await repo.settled;
    final byBody = {for (final m in await messages('c1')) m.body: m.receipt};
    expect(byBody, {'এক': ChatReceipt.read, 'দুই': ChatReceipt.sent});
  });

  test('nothing is sent after dispose', () async {
    server.online = false;
    await compose('c1', 'পরে');
    repo.dispose();
    server.online = true;
    server.requests.clear();
    timers.fire();
    await Future<void>.delayed(Duration.zero);
    expect(server.requests, isEmpty);
  });
}
