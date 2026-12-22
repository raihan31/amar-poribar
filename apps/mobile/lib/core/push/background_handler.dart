import 'dart:convert';
import 'dart:typed_data';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/widgets.dart' show Locale;
import 'package:flutter_local_notifications/flutter_local_notifications.dart';

import '../../l10n/gen/app_localizations.dart';
import '../vibration/vibration_engine.dart';
import 'notification_channels.dart';
import 'push_router.dart';
import 'push_service.dart';
import 'push_store.dart';
import 'quiet_hours.dart';

final _deviceBackgroundPushDeps = BackgroundPushDeps.device();

/// FCM data messages while the app is closed or in the background (T-MOB-42, FR-NUDGE-02, -08).
///
/// Runs in its own isolate, **without Riverpod or Drift**: quiet hours come from
/// `SharedPreferences('quiet_prefs')` (mirrored by `PreferencesController`), the vibration from
/// [DeviceVibrationEngine] and the notification from `flutter_local_notifications`. The client
/// never marks a buzz `delivered` from here (tokens stay in secure storage); the server does that
/// when FCM accepts the message, and the app sends `seen` when the card opens.
@pragma('vm:entry-point')
Future<void> firebaseBackgroundHandler(RemoteMessage message) async {
  try {
    if (Firebase.apps.isEmpty) await Firebase.initializeApp();
  } catch (_) {}
  await handleBackgroundPush(
    PushMessage.fromRemote(message),
    _deviceBackgroundPushDeps,
  );
}

/// What the background handler uses; tests pass fakes.
class BackgroundPushDeps {
  BackgroundPushDeps({
    required this.store,
    required this.vibration,
    required this.notifications,
    this.clock = DateTime.now,
  });

  factory BackgroundPushDeps.device() => BackgroundPushDeps(
        store: SharedPrefsKeyValueStore(),
        vibration: const DeviceVibrationEngine(),
        notifications: LocalNotificationSink(),
      );

  final KeyValueStore store;
  final VibrationEngine vibration;
  final NotificationSink notifications;
  final DateTime Function() clock;
  late final PushIdLedger _handled = PushIdLedger(store);
}

/// One local notification, independent of the plugin so tests can read it back.
class PostedNotification {
  const PostedNotification({
    required this.id,
    required this.channelId,
    required this.title,
    required this.body,
    this.payload,
    this.fullScreenIntent = false,
    this.silent = false,
    this.category,
    this.vibrationPattern,
    this.insistent = false,
  });

  final int id;
  final String channelId;
  final String title;
  final String body;

  /// Where a tap goes: `amarporibar://buzz/<id>`, `amarporibar://call/<id>` or an app path.
  final String? payload;
  final bool fullScreenIntent;

  /// Quiet hours: posted at low importance with no sound or vibration (FR-NOTIF-05).
  final bool silent;
  final AndroidNotificationCategory? category;
  final List<int>? vibrationPattern;

  /// Repeats sound and vibration until answered (incoming call ring).
  final bool insistent;
}

/// Posts local notifications.
abstract class NotificationSink {
  Future<void> show(PostedNotification n);
}

/// [NotificationSink] on `flutter_local_notifications`.
class LocalNotificationSink implements NotificationSink {
  LocalNotificationSink([FlutterLocalNotificationsPlugin? plugin])
      : _plugin = plugin ?? FlutterLocalNotificationsPlugin();

  final FlutterLocalNotificationsPlugin _plugin;
  bool _ready = false;

  /// Android `Notification.FLAG_INSISTENT`.
  static const _flagInsistent = 4;

  @override
  Future<void> show(PostedNotification n) async {
    if (!_ready) {
      await _plugin.initialize(
        const InitializationSettings(
          android: AndroidInitializationSettings('@mipmap/ic_launcher'),
        ),
      );
      _ready = true;
    }
    final pattern = n.vibrationPattern;
    await _plugin.show(
      n.id,
      n.title,
      n.body,
      NotificationDetails(
        android: AndroidNotificationDetails(
          n.channelId,
          n.channelId,
          importance: n.silent ? Importance.low : Importance.max,
          priority: n.silent ? Priority.low : Priority.max,
          silent: n.silent,
          playSound: !n.silent && n.channelId == ChannelIds.calls,
          enableVibration: !n.silent && pattern != null,
          vibrationPattern:
              n.silent || pattern == null ? null : Int64List.fromList(pattern),
          fullScreenIntent: n.fullScreenIntent,
          category: n.category,
          additionalFlags:
              n.insistent ? Int32List.fromList([_flagInsistent]) : null,
        ),
      ),
      payload: n.payload,
    );
  }
}

/// The T-MOB-34 `type` of a push, or the server's `kind` (T-NOTIF push data) mapped to it.
/// Empty when unknown.
String pushType(PushMessage m) {
  if (m.type.isNotEmpty) return m.type;
  return switch (m.data['kind']) {
    'nudge' => 'nudge',
    'message' => 'msg',
    'budget_threshold' => 'budget',
    'daily_reminder' || 'bill_due' || 'dhar_due' => 'reminder',
    'call_incoming' => 'call',
    'invite' => 'invite',
    _ => '',
  };
}

String? _nonEmpty(String? v) => v == null || v.isEmpty ? null : v;

/// The id a push is deduplicated by: the buzz or call id, else the inbox id.
String? pushId(PushMessage m) => switch (pushType(m)) {
      'nudge' => _nonEmpty(m.data['nudgeId']) ?? _nonEmpty(m.id),
      'call' => _nonEmpty(m.data['callId']) ?? _nonEmpty(m.id),
      _ => _nonEmpty(m.id) ?? _nonEmpty(m.data['inboxId']),
    };

/// The buzz sender's name: `senderName`, or `from` (a name, or `{"id","name"}` as JSON).
String? nudgeSenderName(PushMessage m) {
  final n = _nonEmpty(m.data['senderName']);
  if (n != null) return n;
  final from = _nonEmpty(m.data['from']);
  if (from == null) return null;
  if (from.startsWith('{')) {
    try {
      final j = jsonDecode(from);
      if (j is Map && j['name'] is String) return j['name'] as String;
    } catch (_) {}
    return null;
  }
  return from;
}

/// The push itself says the recipient's quiet hours apply (`quiet` = `1` / `true`).
bool pushSaysQuiet(PushMessage m) {
  final q = m.data['quiet'];
  return q == '1' || q == 'true';
}

/// A stable notification id for [id] (FNV-1a, 31 bits), the same in every isolate.
int notificationIdFor(String id) {
  var h = 0x811c9dc5;
  for (final c in utf8.encode(id)) {
    h ^= c;
    h = (h * 0x01000193) & 0xffffffff;
  }
  return h & 0x7fffffff;
}

/// What the handler did, for tests and logs.
enum BackgroundOutcome { posted, duplicate, ignored }

/// Handles one background push: vibrates for a buzz (unless quiet hours), posts the
/// notification on the right channel, and ignores duplicates and unknown types.
Future<BackgroundOutcome> handleBackgroundPush(
  PushMessage m,
  BackgroundPushDeps d,
) async {
  final type = pushType(m);
  const handled = {'nudge', 'msg', 'budget', 'reminder', 'call'};
  if (!handled.contains(type)) return BackgroundOutcome.ignored;
  final id = pushId(m);
  if (id == null) return BackgroundOutcome.ignored;
  if (!await d._handled.claim(id)) {
    return BackgroundOutcome.duplicate;
  }

  final prefs = await readQuietHours(d.store);
  final quiet = pushSaysQuiet(m) || prefs.isQuietAt(d.clock());
  final l10n = lookupAppLocalizations(Locale(prefs.locale));
  final nid = notificationIdFor(id);

  try {
    switch (type) {
      case 'nudge':
        final intensity = Intensity.fromWire(m.data['intensity']);
        if (!quiet) await d.vibration.play(intensity);
        final name = nudgeSenderName(m) ?? l10n.push_nudge_someone;
        final phrase = _nonEmpty(m.data['phrase']) ?? m.body;
        await d.notifications.show(
          PostedNotification(
            id: nid,
            channelId: ChannelIds.nudge,
            title: l10n.push_nudge_title(name),
            body: phrase,
            payload: 'amarporibar://buzz/$id',
            fullScreenIntent: !quiet,
            silent: quiet,
            category: AndroidNotificationCategory.reminder,
            vibrationPattern: intensity.pattern,
          ),
        );
      case 'call':
        await d.notifications.show(
          PostedNotification(
            id: nid,
            channelId: ChannelIds.calls,
            title: m.title,
            body: m.body,
            payload: 'amarporibar://call/$id',
            fullScreenIntent: !quiet,
            silent: quiet,
            category: AndroidNotificationCategory.call,
            vibrationPattern: callRingPattern,
            insistent: !quiet,
          ),
        );
      default:
        final channel = switch (type) {
          'msg' => ChannelIds.chat,
          'budget' => ChannelIds.alerts,
          _ => ChannelIds.reminders,
        };
        final body = m.body.isNotEmpty ? m.body : (m.data['preview'] ?? '');
        await d.notifications.show(
          PostedNotification(
            id: nid,
            channelId: channel,
            title: m.title,
            body: body,
            payload: routeFor(PushMessage({...m.data, 'type': type})),
            silent: quiet,
          ),
        );
    }
  } catch (_) {
    // No notification plugin (tests without a fake, or a broken channel): nothing else to do.
  }
  return BackgroundOutcome.posted;
}
