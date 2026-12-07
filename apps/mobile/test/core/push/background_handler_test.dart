import 'dart:convert';

import 'package:amar_poribar/core/push/background_handler.dart';
import 'package:amar_poribar/core/push/push_service.dart';
import 'package:amar_poribar/core/push/push_store.dart';
import 'package:amar_poribar/core/push/quiet_hours.dart';
import 'package:amar_poribar/core/vibration/vibration_engine.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_test/flutter_test.dart';

class _RecordingSink implements NotificationSink {
  final List<PostedNotification> shown = [];

  @override
  Future<void> show(PostedNotification n) async => shown.add(n);
}

/// 12:00 in Dhaka (outside the default 22:00–06:00 quiet hours).
final _noon = DateTime.utc(2026, 12, 5, 6);

/// 23:00 in Dhaka.
final _night = DateTime.utc(2026, 12, 5, 17);

PushMessage _nudge({
  String id = 'n1',
  String intensity = 'strong',
  Map<String, String> extra = const {},
}) =>
    PushMessage({
      'type': 'nudge',
      'id': id,
      'familyId': 'f1',
      'from': 'আম্মু',
      'phraseId': 'come_eat',
      'phrase': 'খেতে আসুন',
      'intensity': intensity,
      ...extra,
    });

void main() {
  late MemoryKeyValueStore store;
  late RecordingVibrationEngine vibration;
  late _RecordingSink sink;

  BackgroundPushDeps deps(DateTime now) => BackgroundPushDeps(
        store: store,
        vibration: vibration,
        notifications: sink,
        clock: () => now,
      );

  setUp(() {
    store = MemoryKeyValueStore();
    vibration = RecordingVibrationEngine();
    sink = _RecordingSink();
  });

  test('not quiet: strong pattern and a full-screen nudge notification',
      () async {
    final r = await handleBackgroundPush(_nudge(), deps(_noon));

    expect(r, BackgroundOutcome.posted);
    expect(vibration.patterns, [
      [0, 500, 200, 500, 200, 500],
    ]);
    final n = sink.shown.single;
    expect(n.channelId, 'nudge');
    expect(n.fullScreenIntent, isTrue);
    expect(n.silent, isFalse);
    expect(n.title, 'আম্মু আপনাকে কম্পন দিয়েছেন');
    expect(n.body, 'খেতে আসুন');
    expect(n.payload, 'amarporibar://buzz/n1');
    expect(n.category, AndroidNotificationCategory.reminder);
    expect(n.id, notificationIdFor('n1'));
  });

  test('quiet hours: no vibration and a low-importance (silent) notification',
      () async {
    await handleBackgroundPush(_nudge(), deps(_night));

    expect(vibration.patterns, isEmpty);
    final n = sink.shown.single;
    expect(n.channelId, 'nudge');
    expect(n.silent, isTrue);
    expect(n.fullScreenIntent, isFalse);
  });

  test('quiet hours follow the mirrored preferences', () async {
    await writeQuietHours(
      store,
      const QuietHours(start: '11:00', end: '13:00'),
    );
    await handleBackgroundPush(_nudge(), deps(_noon));
    expect(vibration.patterns, isEmpty);

    await writeQuietHours(
      store,
      const QuietHours(start: '22:00', end: '22:00', enabled: false),
    );
    await handleBackgroundPush(_nudge(id: 'n2'), deps(_night));
    expect(vibration.patterns, [Intensity.strong.pattern]);
  });

  test('the server quiet flag also silences', () async {
    await handleBackgroundPush(
      _nudge(extra: {'quiet': '1'}),
      deps(_noon),
    );
    expect(vibration.patterns, isEmpty);
    expect(sink.shown.single.silent, isTrue);
  });

  test('duplicate id ignored', () async {
    await handleBackgroundPush(_nudge(), deps(_noon));
    final again = await handleBackgroundPush(_nudge(), deps(_noon));

    expect(again, BackgroundOutcome.duplicate);
    expect(vibration.patterns, hasLength(1));
    expect(sink.shown, hasLength(1));
  });

  test('concurrent duplicate messages produce one background alert', () async {
    final background = deps(_noon);
    final outcomes = await Future.wait([
      handleBackgroundPush(_nudge(), background),
      handleBackgroundPush(_nudge(), background),
    ]);

    expect(outcomes, [BackgroundOutcome.posted, BackgroundOutcome.duplicate]);
    expect(vibration.patterns, hasLength(1));
    expect(sink.shown, hasLength(1));
  });

  test('the ledger keeps the last 50 ids', () async {
    final ledger = PushIdLedger(store);
    for (var i = 0; i < 60; i++) {
      expect(await ledger.claim('id$i'), isTrue);
    }
    final kept = jsonDecode(store.values[PushStoreKeys.handledIds]!) as List;
    expect(kept, hasLength(50));
    expect(kept.first, 'id10');
    expect(await ledger.claim('id59'), isFalse);
  });

  test('unknown type ignored', () async {
    final r = await handleBackgroundPush(
      const PushMessage({'type': 'mystery', 'id': 'x1'}),
      deps(_noon),
    );
    expect(r, BackgroundOutcome.ignored);
    expect(vibration.patterns, isEmpty);
    expect(sink.shown, isEmpty);
  });

  test('server push data (kind, nudgeId, senderName) is understood', () async {
    await handleBackgroundPush(
      const PushMessage({
        'kind': 'nudge',
        'v': '1',
        'inboxId': 'i1',
        'nudgeId': 'n9',
        'senderId': 'u1',
        'senderName': 'আব্বু',
        'phrase': 'ফোন করুন',
        'intensity': 'soft',
        'quiet': '0',
      }),
      deps(_noon),
    );
    expect(vibration.patterns, [Intensity.soft.pattern]);
    expect(sink.shown.single.title, 'আব্বু আপনাকে কম্পন দিয়েছেন');
    expect(sink.shown.single.payload, 'amarporibar://buzz/n9');
  });

  test('English locale from the mirror', () async {
    await writeQuietHours(store, const QuietHours(locale: 'en'));
    await handleBackgroundPush(_nudge(), deps(_noon));
    expect(sink.shown.single.title, 'আম্মু buzzed you');
  });

  test('msg, budget and reminder post on their channels without vibration',
      () async {
    await handleBackgroundPush(
      const PushMessage({
        'type': 'msg',
        'id': 'm1',
        'conversationId': 'c1',
        'title': 'আম্মু',
        'body': 'ভাত খেয়েছ?',
      }),
      deps(_noon),
    );
    await handleBackgroundPush(
      const PushMessage({'type': 'budget', 'id': 'b1', 'title': 'বাজেট'}),
      deps(_noon),
    );
    await handleBackgroundPush(
      const PushMessage({'type': 'reminder', 'id': 'r1', 'title': 'লিখুন'}),
      deps(_noon),
    );
    expect(sink.shown.map((n) => n.channelId), ['chat', 'alerts', 'reminders']);
    expect(sink.shown.map((n) => n.payload), [
      '/talk/c1',
      '/budget',
      '/notifications',
    ]);
    expect(sink.shown.every((n) => !n.fullScreenIntent), isTrue);
    expect(vibration.patterns, isEmpty);
  });

  test('call rings on the calls channel with a full-screen intent', () async {
    await handleBackgroundPush(
      const PushMessage({
        'type': 'call',
        'id': 'k1',
        'callId': 'call1',
        'title': 'আম্মু',
        'body': 'ভিডিও কল',
      }),
      deps(_noon),
    );
    final n = sink.shown.single;
    expect(n.channelId, 'calls');
    expect(n.fullScreenIntent, isTrue);
    expect(n.insistent, isTrue);
    expect(n.vibrationPattern, [0, 800, 400, 800]);
    expect(n.payload, 'amarporibar://call/call1');
    expect(n.category, AndroidNotificationCategory.call);
  });

  test('notification ids are stable and positive', () {
    expect(notificationIdFor('n1'), notificationIdFor('n1'));
    expect(notificationIdFor('n1'), isNot(notificationIdFor('n2')));
    expect(notificationIdFor('n1'), greaterThanOrEqualTo(0));
  });

  group('QuietHours', () {
    test('default window crosses midnight in Dhaka time', () {
      const q = QuietHours();
      expect(q.isQuietAt(DateTime.utc(2026, 12, 5, 15, 59)), isFalse); // 21:59
      expect(q.isQuietAt(DateTime.utc(2026, 12, 5, 16)), isTrue); // 22:00
      expect(q.isQuietAt(DateTime.utc(2026, 12, 5, 23, 59)), isTrue); // 05:59
      expect(q.isQuietAt(DateTime.utc(2026, 12, 6)), isFalse); // 06:00
    });

    test('broken mirror falls back to the defaults', () async {
      store.values[PushStoreKeys.quietPrefs] = 'not json';
      expect(await readQuietHours(store), const QuietHours());
    });
  });
}
