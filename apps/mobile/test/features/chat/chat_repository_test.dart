import 'dart:async';

import 'package:amar_poribar/data/api/api_exception.dart';
import 'package:amar_poribar/data/api/api_transport.dart';
import 'package:amar_poribar/data/api/comms_api.dart';
import 'package:amar_poribar/data/database/database.dart';
import 'package:amar_poribar/data/realtime/frames.dart';
import 'package:amar_poribar/features/chat/data/chat_repository.dart';
import 'package:amar_poribar/features/chat/data/local_chat_repository.dart';
import 'package:drift/drift.dart' hide isNull, isNotNull;
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const me = 'u-me';
const other = 'u-ammu';
const fam = 'f1';

/// REST stand-in: answers by `METHOD path` through [handlers]; records calls.
class _Transport extends ApiTransport {
  _Transport()
      : super(MockClient((_) async => http.Response('', 500)), 'http://x');

  final List<String> calls = [];
  final List<Object?> bodies = [];
  final Map<String, FutureOr<Object?> Function(Object? body)> handlers = {};

  @override
  Future<dynamic> send(String method, String path, {Object? body}) async {
    calls.add('$method $path');
    bodies.add(body);
    final h = handlers['$method $path'];
    if (h == null) return null;
    return h(body);
  }
}

String _t(int minute) =>
    DateTime.utc(2026, 11, 9, 10, minute).toIso8601String();

Map<String, dynamic> _msg(
  String id, {
  String conv = 'c1',
  String sender = other,
  int minute = 0,
  String body = 'হ্যালো',
  String kind = 'text',
  String? clientId,
  Map<String, dynamic> meta = const {},
}) =>
    {
      'id': id,
      'conversationId': conv,
      'clientId': clientId ?? 'k-$id',
      'senderId': sender,
      'kind': kind,
      'body': body,
      'mediaId': null,
      'meta': meta,
      'createdAt': _t(minute),
      'deletedAt': null,
    };

RealtimeEvent _ev(Map<String, dynamic> frame) => RealtimeEvent.parse(frame)!;

void main() {
  late AppDatabase db;
  late _Transport t;
  late StreamController<RealtimeEvent> events;
  late LocalChatRepository repo;
  var now = DateTime.utc(2026, 11, 9, 11);
  var ids = 0;

  Future<void> seedConversation(String id, {String kind = 'group'}) =>
      db.into(db.conversations).insert(
            ConversationsCompanion.insert(
              id: id,
              familyId: fam,
              kind: kind,
              title: kind == 'group' ? 'সবাই' : 'আম্মু',
              otherUserId: Value(kind == 'direct' ? other : null),
            ),
          );

  setUp(() async {
    db = AppDatabase.memory();
    t = _Transport();
    events = StreamController<RealtimeEvent>.broadcast(sync: true);
    now = DateTime.utc(2026, 11, 9, 11);
    ids = 0;
    repo = LocalChatRepository(
      db,
      CommsApi(t),
      events: events.stream,
      myUserId: () async => me,
      familyId: fam,
      clock: () => now,
      newId: () => 'client-${++ids}',
    );
    await seedConversation('c1');
  });

  tearDown(() async {
    repo.dispose();
    await events.close();
    await db.close();
  });

  Future<void> push(Map<String, dynamic> frame) async {
    events.add(_ev(frame));
    await repo.settled;
  }

  test('realtime message is inserted once even when delivered twice', () async {
    final frame = {'t': 'msg', 'message': _msg('m1', minute: 1)};
    await push(frame);
    await push(frame);

    final list = await repo.watchMessages('c1').first;
    expect(list.map((m) => m.id), ['m1']);
    expect(list.single.body, 'হ্যালো');
    final convs = await repo.watchConversations().first;
    expect(convs.single.unread, 1);
    expect(convs.single.lastPreview, 'হ্যালো');
    expect(convs.single.lastMessageId, 'm1');
  });

  test('unread counts others only, not the open conversation; markRead resets',
      () async {
    await push({'t': 'msg', 'message': _msg('m1', minute: 1)});
    await push({'t': 'msg', 'message': _msg('m2', minute: 2)});
    await push({'t': 'msg', 'message': _msg('m3', minute: 3, sender: me)});
    expect(await repo.watchTotalUnread().first, 2);

    repo.setOpenConversation('c1');
    await push({'t': 'msg', 'message': _msg('m4', minute: 4)});
    expect(await repo.watchTotalUnread().first, 2);
    repo.setOpenConversation(null);

    await repo.markRead('c1', 'm4');
    expect(await repo.watchTotalUnread().first, 0);
    expect(t.calls.last, 'POST /v1/conversations/c1/read');
    expect(t.bodies.last, {'upTo': 'm4'});
    final c = (await repo.watchConversations().first).single;
    expect(c.lastReadMessageId, 'm4');
  });

  test('a read receipt from my other device clears unread', () async {
    await push({'t': 'msg', 'message': _msg('m1', minute: 1)});
    await push({
      't': 'msg.receipt',
      'conversationId': 'c1',
      'userId': me,
      'upTo': 'm1',
    });
    expect(await repo.watchTotalUnread().first, 0);
  });

  test('cache is trimmed to the last 500 messages per conversation', () async {
    await seedConversation('c2');
    for (var i = 0; i < 505; i++) {
      final id = 'm${i.toString().padLeft(4, '0')}';
      final m = _msg(id, minute: 0)
        ..['createdAt'] = DateTime.utc(2026, 11, 9, 10)
            .add(Duration(seconds: i))
            .toIso8601String();
      await push({'t': 'msg', 'message': m});
    }
    await push({'t': 'msg', 'message': _msg('other', conv: 'c2')});

    final rows = await (db.select(db.messages)
          ..where((m) => m.conversationId.equals('c1')))
        .get();
    expect(rows, hasLength(chatCacheLimit));
    final ids = rows.map((r) => r.id).toSet();
    expect(ids.contains('m0000'), isFalse);
    expect(ids.contains('m0004'), isFalse);
    expect(ids.contains('m0005'), isTrue);
    expect(ids.contains('m0504'), isTrue);
    expect(await repo.watchMessages('c2').first, hasLength(1));
  });

  test('receipts move my messages to read up to the given message', () async {
    await push({'t': 'msg', 'message': _msg('m1', minute: 1, sender: me)});
    await push({'t': 'msg', 'message': _msg('m2', minute: 2, sender: me)});
    await push({'t': 'msg', 'message': _msg('m3', minute: 3, sender: me)});

    await push({
      't': 'msg.receipt',
      'conversationId': 'c1',
      'userId': other,
      'upTo': 'm2',
    });

    final byId = {
      for (final m in await repo.watchMessages('c1').first) m.id: m.receipt,
    };
    expect(byId, {
      'm1': ChatReceipt.read,
      'm2': ChatReceipt.read,
      'm3': ChatReceipt.sent,
    });

    // A later copy of m1 without receipts does not move it back.
    await push({'t': 'msg', 'message': _msg('m1', minute: 1, sender: me)});
    final m1 =
        (await repo.watchMessages('c1').first).firstWhere((m) => m.id == 'm1');
    expect(m1.receipt, ChatReceipt.read);
  });

  test('a deleted message loses its body and shows the deleted state',
      () async {
    await push({'t': 'msg', 'message': _msg('m1', minute: 1)});
    await push({
      't': 'msg.deleted',
      'messageId': 'm1',
      'conversationId': 'c1',
      'ts': _t(5),
    });
    final m = (await repo.watchMessages('c1').first).single;
    expect(m.isDeleted, isTrue);
    expect(m.body, isNull);
    expect(m.deletedAt, _t(5));
    final c = (await repo.watchConversations().first).single;
    expect(c.lastPreview, chatDeletedPreview);
    expect(chatDeletedPreview, 'মুছে ফেলা হয়েছে');
  });

  test('deleteMine: only my own message, only within 24 h', () async {
    await push({'t': 'msg', 'message': _msg('mine', minute: 1, sender: me)});
    await push({'t': 'msg', 'message': _msg('theirs', minute: 2)});

    await expectLater(
      repo.deleteMine('theirs'),
      throwsA(
        isA<ChatDeleteNotAllowed>().having((e) => e.reason, 'r', 'not_mine'),
      ),
    );

    now = DateTime.utc(2026, 11, 10, 10, 2);
    await expectLater(
      repo.deleteMine('mine'),
      throwsA(
        isA<ChatDeleteNotAllowed>()
            .having((e) => e.reason, 'r', 'window_closed'),
      ),
    );

    now = DateTime.utc(2026, 11, 10, 9);
    await repo.deleteMine('mine');
    expect(t.calls.last, 'DELETE /v1/messages/mine');
    final m = (await repo.watchMessages('c1').first)
        .firstWhere((m) => m.id == 'mine');
    expect(m.isDeleted, isTrue);
    expect(m.body, isNull);
  });

  test('sendText queues offline as sending and sends in order on reconnect',
      () async {
    var online = false;
    t.handlers['POST /v1/conversations/c1/messages'] = (body) {
      if (!online) throw ApiException(0, 'offline');
      final b = body! as Map<String, dynamic>;
      final id = 'srv-${b['id']}';
      return _msg(
        id,
        sender: me,
        body: b['body'] as String,
        clientId: b['id'] as String,
        minute: 30,
      );
    };
    t.handlers['GET /v1/families/f1/conversations'] = (_) => {
          'totalUnread': 0,
          'items': <Object>[],
        };

    final a = await repo.sendText('c1', '  প্রথম  ');
    await repo.flushOutbox();
    final b = await repo.sendText('c1', 'দ্বিতীয়');
    await repo.flushOutbox();
    expect(a, 'client-1');
    expect(b, 'client-2');

    var list = await repo.watchMessages('c1').first;
    expect(list.map((m) => m.receipt).toSet(), {ChatReceipt.sending});
    expect(list.map((m) => m.body), ['দ্বিতীয়', 'প্রথম']);
    final outbox = await db.select(db.outboxMessages).get();
    expect(outbox, hasLength(2));
    expect(outbox.first.attempts, greaterThan(0));
    final c = (await repo.watchConversations().first).single;
    expect(c.lastPreview, 'দ্বিতীয়');

    online = true;
    await repo.catchUp();

    final sends = [
      for (var i = 0; i < t.calls.length; i++)
        if (t.calls[i] == 'POST /v1/conversations/c1/messages' &&
            (t.bodies[i]! as Map)['body'] != null)
          (t.bodies[i]! as Map)['id'],
    ];
    // The last two sends are the successful ones, in creation order.
    expect(sends.sublist(sends.length - 2), ['client-1', 'client-2']);
    list = await repo.watchMessages('c1').first;
    expect(list.map((m) => m.id).toSet(), {'srv-client-1', 'srv-client-2'});
    expect(list.every((m) => m.receipt == ChatReceipt.sent), isTrue);
    expect(await db.select(db.outboxMessages).get(), isEmpty);
    expect(await repo.watchTotalUnread().first, 0);
  });

  test('the socket copy of my sent message does not duplicate it', () async {
    t.handlers['POST /v1/conversations/c1/messages'] = (body) {
      final b = body! as Map<String, dynamic>;
      return _msg('srv-1', sender: me, body: 'x', clientId: b['id'] as String);
    };
    final cid = await repo.sendText('c1', 'x');
    // The socket delivers before the REST reply is applied.
    await push({
      't': 'msg',
      'message': _msg('srv-1', sender: me, body: 'x', clientId: cid),
    });
    await repo.flushOutbox();
    final list = await repo.watchMessages('c1').first;
    expect(list.map((m) => m.id), ['srv-1']);
    expect(await repo.watchTotalUnread().first, 0);
  });

  test('rejected message is marked failed and leaves the queue', () async {
    t.handlers['POST /v1/conversations/c1/messages'] =
        (_) => throw ApiException(400, 'bad', code: 'invalid_request');
    await repo.sendText('c1', 'x');
    await repo.flushOutbox();
    final m = (await repo.watchMessages('c1').first).single;
    expect(m.receipt, ChatReceipt.failed);
    expect(await db.select(db.outboxMessages).get(), isEmpty);
  });

  test('sendText rejects blank and over-long text', () async {
    expect(() => repo.sendText('c1', '   '), throwsArgumentError);
    expect(
      () => repo.sendText('c1', 'ক' * (chatMaxTextLength + 1)),
      throwsArgumentError,
    );
  });

  test('catch-up merges conversations and newer messages without duplicates',
      () async {
    await push({'t': 'msg', 'message': _msg('m1', minute: 1)});
    await push({'t': 'msg', 'message': _msg('m2', minute: 2)});

    t.handlers['GET /v1/families/f1/conversations'] = (_) => {
          'totalUnread': 3,
          'items': [
            {
              'id': 'c1',
              'kind': 'group',
              'title': 'সবাই',
              'unread': 3,
              'last': {
                'id': 'm4',
                'kind': 'text',
                'preview': 'চার',
                'senderId': other,
                'createdAt': _t(4),
              },
              'members': [
                {'userId': me, 'displayName': 'আব্বু'},
                {'userId': other, 'displayName': 'আম্মু'},
              ],
            },
            {
              'id': 'c9',
              'kind': 'direct',
              'unread': 0,
              'members': [
                {'userId': me, 'displayName': 'আব্বু'},
                {'userId': 'u-dadi', 'displayName': 'দাদি'},
              ],
            },
          ],
        };
    // Page 1 (newest first) has m4, m3; page 2 reaches m2 which we already hold.
    t.handlers['GET /v1/conversations/c1/messages'] = (_) => {
          'items': [
            _msg('m4', minute: 4, body: 'চার'),
            _msg('m3', minute: 3),
          ],
          'nextCursor': 'm3',
        };
    t.handlers['GET /v1/conversations/c1/messages?cursor=m3'] = (_) => {
          'items': [_msg('m2', minute: 2), _msg('m1', minute: 1)],
          'nextCursor': null,
        };
    t.handlers['GET /v1/conversations/c9/messages'] = (_) => {
          'items': <Object>[],
          'nextCursor': null,
        };

    await repo.catchUp();
    await repo.catchUp();

    final list = await repo.watchMessages('c1').first;
    expect(list.map((m) => m.id), ['m4', 'm3', 'm2', 'm1']);
    final convs = await repo.watchConversations().first;
    expect(convs.map((c) => c.id), ['c1', 'c9']);
    expect(convs.first.unread, 3);
    expect(convs.first.lastPreview, 'চার');
    final direct = convs.last;
    expect(direct.title, 'দাদি');
    expect(direct.otherUserId, 'u-dadi');
    expect(await repo.watchTotalUnread().first, 3);
    // The second catch-up finds c1 up to date and fetches no page for it.
    expect(
      t.calls.where((c) => c == 'GET /v1/conversations/c1/messages'),
      hasLength(1),
    );
  });

  test('system cards are stored by card kind with their meta', () async {
    await push({
      't': 'msg',
      'message': _msg(
        'card1',
        kind: 'system',
        body: '',
        meta: {'card': 'expense', 'amountPaisa': 85000, 'category': 'বাজার'},
      )..['senderId'] = null,
    });
    await push({
      't': 'msg',
      'message': _msg(
        'card2',
        minute: 1,
        kind: 'system',
        body: '',
        meta: {'card': 'nudge_reply'},
      )..['senderId'] = null,
    });
    final list = await repo.watchMessages('c1').first;
    expect(list.map((m) => m.kind), ['nudge', 'expense']);
    final expense = list.last;
    expect(expense.isCard, isTrue);
    expect(expense.senderId, '');
    expect(expense.meta['amountPaisa'], 85000);
  });

  test('openDirect returns the cached direct conversation or opens one',
      () async {
    await seedConversation('c-ammu', kind: 'direct');
    expect(await repo.openDirect(other), 'c-ammu');
    expect(t.calls, isEmpty);

    t.handlers['POST /v1/families/f1/conversations'] = (_) => {
          'id': 'c-dadi',
          'kind': 'direct',
          'title': 'দাদি',
          'unread': 0,
          'members': [
            {'userId': me},
            {'userId': 'u-dadi', 'displayName': 'দাদি'},
          ],
        };
    expect(await repo.openDirect('u-dadi'), 'c-dadi');
    expect(t.bodies.last, {'withUserId': 'u-dadi'});
    expect(await repo.openDirect('u-dadi'), 'c-dadi');
    expect(
      t.calls.where((c) => c == 'POST /v1/families/f1/conversations'),
      hasLength(1),
    );
  });

  test('loadOlder fetches the page before the oldest cached message', () async {
    await push({'t': 'msg', 'message': _msg('m5', minute: 5)});
    t.handlers['GET /v1/conversations/c1/messages?cursor=m5'] = (_) => {
          'items': [_msg('m4', minute: 4), _msg('m3', minute: 3)],
          'nextCursor': 'm3',
        };
    await repo.loadOlder('c1');
    final list = await repo.watchMessages('c1').first;
    expect(list.map((m) => m.id), ['m5', 'm4', 'm3']);
    expect(await repo.watchTotalUnread().first, 1);
  });

  test('markRead offline is retried on catch-up', () async {
    t.handlers['POST /v1/conversations/c1/read'] =
        (_) => throw ApiException(0, 'offline');
    await repo.markRead('c1', 'm1');
    t.handlers.remove('POST /v1/conversations/c1/read');
    t.handlers['GET /v1/families/f1/conversations'] =
        (_) => {'totalUnread': 0, 'items': <Object>[]};
    await repo.catchUp();
    expect(
      t.calls.where((c) => c == 'POST /v1/conversations/c1/read'),
      hasLength(2),
    );
  });
}
