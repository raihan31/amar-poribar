import 'dart:async';

import 'package:amar_poribar/data/api/api_exception.dart';
import 'package:amar_poribar/data/api/api_transport.dart';
import 'package:amar_poribar/data/api/comms_api.dart';
import 'package:amar_poribar/data/database/database.dart';
import 'package:amar_poribar/data/realtime/frames.dart';
import 'package:amar_poribar/features/buzz/data/nudge_repository.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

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

void main() {
  late AppDatabase db;
  late _Transport t;
  late StreamController<RealtimeEvent> events;
  late LocalNudgeRepository repo;
  var now = DateTime.utc(2026, 11, 9, 10);

  setUp(() {
    db = AppDatabase.memory();
    t = _Transport();
    events = StreamController<RealtimeEvent>.broadcast();
    now = DateTime.utc(2026, 11, 9, 10);
    repo = LocalNudgeRepository(
      db,
      CommsApi(t),
      familyId: 'f1',
      events: events.stream,
      clock: () => now,
    );
  });

  tearDown(() async {
    repo.dispose();
    await events.close();
    await db.close();
  });

  test('phrases work offline from the seeded catalogue', () async {
    t.handlers['GET /v1/nudge-phrases?locale=bn'] =
        (_) => throw ApiException(0, 'offline');
    final p = await repo.phrases();
    expect(p.map((x) => x.textBn), [
      'খেতে আসুন',
      'ফোন করুন',
      'বাড়ি আসুন',
      'খরচ লিখুন',
      'ওষুধ খান',
      'শুধু ডাকছি',
      'বাজেট শেষ',
    ]);
  });

  test('phrases refresh from the server at most once an hour', () async {
    t.handlers['GET /v1/nudge-phrases?locale=bn'] = (_) => {
          'items': [
            {
              'id': 'come_eat',
              'text': 'খেতে আসুন',
              'textBn': 'খেতে আসুন',
              'textEn': 'Come and eat',
            },
            {
              'id': 'new_one',
              'text': 'নতুন',
              'textBn': 'নতুন',
              'textEn': 'New',
            },
          ],
        };
    final p = await repo.phrases();
    expect(p.map((x) => x.id), ['come_eat', 'new_one']);
    expect(p.last.textEn, 'New');

    await repo.phrases();
    expect(t.calls.where((c) => c.startsWith('GET')), hasLength(1));
    now = now.add(const Duration(hours: 2));
    await repo.phrases();
    expect(t.calls.where((c) => c.startsWith('GET')), hasLength(2));
  });

  test('an empty server catalogue never wipes the local one', () async {
    t.handlers['GET /v1/nudge-phrases?locale=bn'] =
        (_) => {'items': <Object>[]};
    expect(await repo.phrases(), hasLength(7));
  });

  test('send posts the contract body and logs one row per recipient', () async {
    t.handlers['POST /v1/families/f1/nudges'] = (_) => {
          'items': [
            {
              'nudgeId': 'n1',
              'recipientId': 'u-ammu',
              'state': 'sent',
              'quietNow': true,
            },
            {'nudgeId': 'n2', 'recipientId': 'u-dadi', 'state': 'delivered'},
          ],
        };
    final r = await repo.send(
      recipientIds: ['u-ammu', 'u-dadi'],
      phraseId: 'come_eat',
      intensity: Intensity.strong,
    );
    expect(t.bodies.single, {
      'recipientIds': ['u-ammu', 'u-dadi'],
      'phraseId': 'come_eat',
      'intensity': 'strong',
    });
    expect(r.nudges.map((n) => n.nudgeId), ['n1', 'n2']);
    expect(r.quietRecipients, ['u-ammu']);

    final rows = await db.select(db.nudgeLog).get();
    expect(rows, hasLength(2));
    final n1 = rows.firstWhere((x) => x.id == 'n1');
    expect(n1.direction, 'sent');
    expect(n1.phraseText, 'খেতে আসুন');
    expect(n1.intensity, 'strong');
    expect(rows.firstWhere((x) => x.id == 'n2').state, 'delivered');
  });

  test('the {nudges:[{id}]} response shape is accepted too', () {
    final n = parseSentNudges({
      'nudges': [
        {'id': 'n9', 'recipientId': 'u1', 'state': 'sent'},
        {'id': 3},
      ],
    });
    expect(n.single.nudgeId, 'n9');
  });

  test('429 nudge_rate_limited becomes NudgeRateLimited', () async {
    t.handlers['POST /v1/families/f1/nudges'] = (_) => throw ApiException(
          429,
          'too many',
          code: 'nudge_rate_limited',
        );
    expect(
      () => repo.send(
        recipientIds: ['u-ammu'],
        phraseId: 'come_eat',
        intensity: Intensity.medium,
      ),
      throwsA(isA<NudgeRateLimited>()),
    );
  });

  test('nudge.state frames move the state forward only', () async {
    t.handlers['POST /v1/families/f1/nudges'] = (_) => {
          'items': [
            {'nudgeId': 'n1', 'recipientId': 'u-ammu', 'state': 'sent'},
          ],
        };
    await repo.send(
      recipientIds: ['u-ammu'],
      phraseId: 'come_eat',
      intensity: Intensity.medium,
    );
    final seen = <NudgeState>[];
    final sub = repo.watchState('n1').listen(seen.add);
    addTearDown(sub.cancel);
    await pumpEventQueue();

    events.add(const NudgeStateEvent(nudgeId: 'n1', state: 'seen'));
    await repo.settled;
    await pumpEventQueue();
    events.add(const NudgeStateEvent(nudgeId: 'n1', state: 'delivered'));
    await repo.settled;
    await pumpEventQueue();
    events.add(
      const NudgeStateEvent(nudgeId: 'n1', state: 'replied', reply: 'coming'),
    );
    await repo.settled;
    await pumpEventQueue();

    expect(seen, [NudgeState.sent, NudgeState.seen, NudgeState.replied]);
    final row = await db.select(db.nudgeLog).getSingle();
    expect(row.reply, 'coming');
  });

  test('a received buzz is logged once; seen and reply go to the server',
      () async {
    const e = NudgeEvent(
      nudgeId: 'n5',
      from: 'u-ammu',
      phraseId: 'come_home',
      phrase: '',
      intensity: 'soft',
    );
    events
      ..add(e)
      ..add(e);
    await pumpEventQueue();
    await repo.settled;
    final row = await db.select(db.nudgeLog).getSingle();
    expect(row.direction, 'received');
    expect(row.phraseText, 'বাড়ি আসুন');
    expect(row.intensity, 'soft');

    await repo.markSeen('n5');
    await repo.reply('n5', NudgeReply.coming);
    expect(t.calls, ['POST /v1/nudges/n5/seen', 'POST /v1/nudges/n5/reply']);
    expect(t.bodies.last, {'reply': 'coming'});
    final after = await db.select(db.nudgeLog).getSingle();
    expect(after.state, 'replied');
    expect(after.reply, 'coming');
  });

  test('intensity patterns match FR-NUDGE-02', () {
    expect(Intensity.soft.pattern, [0, 200]);
    expect(Intensity.medium.pattern, [0, 300, 150, 300]);
    expect(Intensity.strong.pattern, [0, 500, 200, 500, 200, 500]);
    expect(Intensity.fromWire('normal'), Intensity.medium);
  });
}
