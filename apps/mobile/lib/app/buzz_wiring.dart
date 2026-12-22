import 'dart:async';

import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/push/foreground_handler.dart';
import '../core/push/push_store.dart';
import '../core/push/quiet_hours.dart';
import '../core/speech/nudge_speaker.dart';
import '../core/vibration/vibration_engine.dart';
import '../data/realtime/realtime_providers.dart';
import '../features/settings/state/preferences_controller.dart';
import '../presentation/providers/auth_provider.dart';
import 'push_wiring.dart';
import 'router.dart';

/// The clock quiet hours are checked against; tests override it.
final buzzClockProvider = Provider<DateTime Function()>((ref) => DateTime.now);

/// The user's quiet hours apply right now (FR-NOTIF-05), from the saved preferences.
final quietNowProvider = Provider<bool Function()>((ref) {
  final clock = ref.watch(buzzClockProvider);
  return () {
    final p = ref.read(preferencesProvider);
    return QuietHours(start: p.quietStart, end: p.quietEnd).isQuietAt(clock());
  };
});

/// The buzz received while the app is open (T-MOB-42).
final foregroundNudgeHandlerProvider = Provider<ForegroundNudgeHandler>((ref) {
  return ForegroundNudgeHandler(
    vibration: ref.watch(vibrationEngineProvider),
    go: ref.read(deepLinkProvider),
    ledger: ref.watch(pushIdLedgerProvider),
    quietNow: ref.watch(quietNowProvider),
  );
});

/// Speaks the phrase when the incoming card opens (T-MOB-43 calls it).
final nudgeSpeakerProvider = Provider<NudgeSpeaker>(
  (ref) => NudgeSpeaker(
    ref.watch(voiceServiceProvider),
    quietNow: ref.watch(quietNowProvider),
  ),
);

/// Taps on local notifications (and the notification that launched the app, e.g. a buzz
/// full-screen intent), as payload strings. Tests override it.
final notificationTapsProvider = Provider<Stream<String>>((ref) {
  final ctl = StreamController<String>();
  Future<void> start() async {
    try {
      final plugin = FlutterLocalNotificationsPlugin();
      await plugin.initialize(
        const InitializationSettings(
          android: AndroidInitializationSettings('@mipmap/ic_launcher'),
        ),
        onDidReceiveNotificationResponse: (r) {
          final p = r.payload;
          if (p != null && !ctl.isClosed) ctl.add(p);
        },
      );
      final launch = await plugin.getNotificationAppLaunchDetails();
      final p = launch?.notificationResponse?.payload;
      if ((launch?.didNotificationLaunchApp ?? false) &&
          p != null &&
          !ctl.isClosed) {
        ctl.add(p);
      }
    } catch (_) {
      // No plugin (tests, desktop): no taps.
    }
  }

  unawaited(start());
  ref.onDispose(ctl.close);
  return ctl.stream;
});

/// Starts the foreground buzz path: realtime `nudge` frames and foreground `nudge` pushes
/// vibrate and open the incoming card; local notification taps open their route. Watch it once
/// from the app widget.
final foregroundBuzzWiringProvider = Provider<void>((ref) {
  final handler = ref.watch(foregroundNudgeHandlerProvider);
  final go = ref.read(deepLinkProvider);
  final subs = <StreamSubscription<Object?>>[
    ref.watch(realtimeClientProvider).events.listen((e) {
      if (e is NudgeEvent) {
        unawaited(
          handler.onBuzz(
            nudgeId: e.nudgeId,
            intensity: e.intensity,
            quiet: e.quiet,
          ),
        );
      }
    }),
    ref.watch(pushServiceProvider).foreground.listen((m) {
      unawaited(handler.onPush(m));
    }),
    ref.watch(notificationTapsProvider).listen((p) {
      final r = routeForPayload(p);
      if (r != null) go(r);
    }),
  ];
  ref.onDispose(() {
    for (final s in subs) {
      unawaited(s.cancel());
    }
  });
});
