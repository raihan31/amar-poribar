// AC-17 (T-MOB-42), emulator job: a buzz data message makes the phone vibrate with the pattern
// of its intensity and opens screen 6 (`/buzz/incoming/:id`).
//
// Run: flutter test integration_test/buzz_receive_test.dart -d emulator-5554
//
// The FCM message is injected through the push service test hook (`FakePushService.emit`, the
// same path `FirebaseMessaging.onMessage` feeds) and, for the closed-app path, by calling the
// background handler entry with the plugin set replaced by recorders.
import 'package:amar_poribar/app/buzz_wiring.dart';
import 'package:amar_poribar/app/push_wiring.dart';
import 'package:amar_poribar/app/router.dart';
import 'package:amar_poribar/core/push/background_handler.dart';
import 'package:amar_poribar/core/push/push_service.dart';
import 'package:amar_poribar/core/push/push_store.dart';
import 'package:amar_poribar/core/vibration/vibration_engine.dart';
import 'package:amar_poribar/data/realtime/realtime_providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:integration_test/integration_test.dart';

import '../test/helpers/fake_realtime_server.dart';

class _RecordingSink implements NotificationSink {
  final List<PostedNotification> shown = [];

  @override
  Future<void> show(PostedNotification n) async => shown.add(n);
}

PushMessage _buzz(String id, String intensity) => PushMessage({
      'type': 'nudge',
      'id': id,
      'from': 'আম্মু',
      'phraseId': 'come_eat',
      'phrase': 'খেতে আসুন',
      'intensity': intensity,
    });

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('foreground buzz: recorded pattern and screen 6', (t) async {
    final vibration = RecordingVibrationEngine();
    final push = FakePushService();
    final router = GoRouter(
      routes: [
        GoRoute(path: '/', builder: (_, __) => const Text('home')),
        GoRoute(
          path: '/buzz/incoming/:nudgeId',
          builder: (_, s) => Text('incoming ${s.pathParameters['nudgeId']}'),
        ),
      ],
    );
    final server = FakeRealtimeServer();
    await t.pumpWidget(
      ProviderScope(
        overrides: [
          realtimeClientProvider.overrideWithValue(
            RealtimeClient(
              connector: server.connect,
              accessToken: () async => null,
              refreshToken: (_) async => null,
              deviceId: () async => 'dev',
            ),
          ),
          pushServiceProvider.overrideWithValue(push),
          vibrationEngineProvider.overrideWithValue(vibration),
          pushKeyValueStoreProvider.overrideWithValue(MemoryKeyValueStore()),
          notificationTapsProvider.overrideWithValue(const Stream.empty()),
          deepLinkProvider.overrideWithValue(router.go),
          quietNowProvider.overrideWithValue(() => false),
        ],
        child: Consumer(
          builder: (context, ref, _) {
            ref.watch(foregroundBuzzWiringProvider);
            return MaterialApp.router(routerConfig: router);
          },
        ),
      ),
    );
    await t.pumpAndSettle();

    push.emit(_buzz('n1', 'strong'));
    await t.pumpAndSettle();

    expect(vibration.patterns, [
      [0, 500, 200, 500, 200, 500],
    ]);
    expect(
      router.routerDelegate.currentConfiguration.uri.path,
      '/buzz/incoming/n1',
    );
    expect(find.text('incoming n1'), findsOneWidget);
  });

  testWidgets('closed app: background handler vibrates and posts the card',
      (t) async {
    final vibration = RecordingVibrationEngine();
    final sink = _RecordingSink();
    await handleBackgroundPush(
      _buzz('n2', 'soft'),
      BackgroundPushDeps(
        store: MemoryKeyValueStore(),
        vibration: vibration,
        notifications: sink,
        clock: () => DateTime.utc(2026, 12, 5, 6), // 12:00 Dhaka
      ),
    );
    expect(vibration.patterns, [
      [0, 200],
    ]);
    expect(sink.shown.single.fullScreenIntent, isTrue);
    expect(sink.shown.single.payload, 'amarporibar://buzz/n2');
  });
}
