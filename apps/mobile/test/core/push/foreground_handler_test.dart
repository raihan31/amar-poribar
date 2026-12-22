import 'dart:async';

import 'package:amar_poribar/app/buzz_wiring.dart';
import 'package:amar_poribar/app/push_wiring.dart';
import 'package:amar_poribar/app/router.dart';
import 'package:amar_poribar/core/push/background_handler.dart';
import 'package:amar_poribar/core/push/foreground_handler.dart';
import 'package:amar_poribar/core/push/push_service.dart';
import 'package:amar_poribar/core/push/push_store.dart';
import 'package:amar_poribar/core/vibration/vibration_engine.dart';
import 'package:amar_poribar/data/realtime/realtime_providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/fake_realtime_server.dart';

PushMessage _nudge(String id, {String intensity = 'strong'}) => PushMessage({
      'type': 'nudge',
      'id': id,
      'from': 'আম্মু',
      'phraseId': 'come_eat',
      'phrase': 'খেতে আসুন',
      'intensity': intensity,
    });

void main() {
  late RecordingVibrationEngine vibration;
  late List<String> routes;
  late MemoryKeyValueStore store;
  var quiet = false;

  ForegroundNudgeHandler handler() => ForegroundNudgeHandler(
        vibration: vibration,
        go: routes.add,
        ledger: PushIdLedger(store),
        quietNow: () => quiet,
      );

  setUp(() {
    vibration = RecordingVibrationEngine();
    routes = [];
    store = MemoryKeyValueStore();
    quiet = false;
  });

  test('a nudge push vibrates with its pattern and opens the incoming card',
      () async {
    expect(await handler().onPush(_nudge('n1')), isTrue);
    expect(vibration.patterns, [
      [0, 500, 200, 500, 200, 500],
    ]);
    expect(routes, ['/buzz/incoming/n1']);
  });

  test('a realtime buzz does the same; the same id twice is handled once',
      () async {
    final h = handler();
    await h.onBuzz(nudgeId: 'n2', intensity: 'soft');
    await h.onPush(_nudge('n2'));
    expect(vibration.patterns, [Intensity.soft.pattern]);
    expect(routes, ['/buzz/incoming/n2']);
  });

  test('a buzz the background handler already handled is not replayed',
      () async {
    await handleBackgroundPush(
      _nudge('n3'),
      BackgroundPushDeps(
        store: store,
        vibration: RecordingVibrationEngine(),
        notifications: _NullSink(),
      ),
    );
    expect(await handler().onBuzz(nudgeId: 'n3'), isFalse);
    expect(vibration.patterns, isEmpty);
    expect(routes, isEmpty);
  });

  test('quiet hours: no vibration, the card still opens', () async {
    quiet = true;
    await handler().onPush(_nudge('n4'));
    expect(vibration.patterns, isEmpty);
    expect(routes, ['/buzz/incoming/n4']);

    quiet = false;
    await handler().onBuzz(nudgeId: 'n5', quiet: true);
    expect(vibration.patterns, isEmpty);
    expect(routes.last, '/buzz/incoming/n5');
  });

  test('other push types are left to the inbox', () async {
    expect(
      await handler().onPush(const PushMessage({'type': 'msg', 'id': 'm1'})),
      isFalse,
    );
    expect(vibration.patterns, isEmpty);
    expect(routes, isEmpty);
  });

  test('notification payloads map to routes', () {
    expect(routeForPayload('amarporibar://buzz/n1'), '/buzz/incoming/n1');
    expect(routeForPayload('amarporibar://call/c1'), '/call/c1');
    expect(routeForPayload('/talk/c1'), '/talk/c1');
    expect(routeForPayload('reminder'), isNull);
    expect(routeForPayload(null), isNull);
  });

  test('wiring: realtime nudge frame, foreground push and a tap', () async {
    final server = FakeRealtimeServer();
    final push = FakePushService();
    final taps = StreamController<String>();
    final client = RealtimeClient(
      connector: server.connect,
      accessToken: () async => 'tok',
      refreshToken: (_) async => null,
      deviceId: () async => 'dev',
      familyId: 'fam',
    );
    final container = ProviderContainer(
      overrides: [
        realtimeClientProvider.overrideWithValue(client),
        pushServiceProvider.overrideWithValue(push),
        notificationTapsProvider.overrideWithValue(taps.stream),
        vibrationEngineProvider.overrideWithValue(vibration),
        pushKeyValueStoreProvider.overrideWithValue(store),
        deepLinkProvider.overrideWithValue(routes.add),
        quietNowProvider.overrideWithValue(() => false),
      ],
    );
    addTearDown(() async {
      container.dispose();
      await client.dispose();
      await taps.close();
    });
    container.read(foregroundBuzzWiringProvider);
    await client.connect();

    server.serverSend({
      't': 'nudge',
      'nudgeId': 'n10',
      'from': {'id': 'u1', 'name': 'আম্মু'},
      'phraseId': 'come_eat',
      'phrase': 'খেতে আসুন',
      'intensity': 'medium',
    });
    await pumpEventQueue();
    push.emit(_nudge('n11', intensity: 'soft'));
    await pumpEventQueue();
    taps.add('amarporibar://buzz/n12');
    await pumpEventQueue();

    expect(vibration.patterns, [
      Intensity.medium.pattern,
      Intensity.soft.pattern,
    ]);
    expect(routes, [
      '/buzz/incoming/n10',
      '/buzz/incoming/n11',
      '/buzz/incoming/n12',
    ]);
  });
}

class _NullSink implements NotificationSink {
  @override
  Future<void> show(PostedNotification n) async {}
}
