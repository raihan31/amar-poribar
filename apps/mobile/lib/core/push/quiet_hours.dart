import 'dart:convert';

import 'push_store.dart';

/// The user's quiet hours (FR-NOTIF-05): `HH:mm` in Asia/Dhaka, default 22:00 to 06:00. During
/// them a buzz or notification makes no vibration or sound, but is still shown and kept.
class QuietHours {
  const QuietHours({
    this.start = '22:00',
    this.end = '06:00',
    this.enabled = true,
    this.locale = 'bn',
  });

  final String start;
  final String end;
  final bool enabled;

  /// The app language, so the background isolate writes notifications in it.
  final String locale;

  /// Asia/Dhaka is UTC+6 all year (no daylight saving).
  static const dhakaOffset = Duration(hours: 6);

  /// True when [now] falls inside the window. The window may cross midnight (22:00 to 06:00);
  /// equal start and end means no quiet time.
  bool isQuietAt(DateTime now) {
    if (!enabled) return false;
    final s = _minutes(start);
    final e = _minutes(end);
    if (s == null || e == null || s == e) return false;
    final local = now.toUtc().add(dhakaOffset);
    final m = local.hour * 60 + local.minute;
    return s < e ? (m >= s && m < e) : (m >= s || m < e);
  }

  static int? _minutes(String hhmm) {
    final p = hhmm.split(':');
    if (p.length < 2) return null;
    final h = int.tryParse(p[0]);
    final m = int.tryParse(p[1]);
    if (h == null || m == null || h < 0 || h > 23 || m < 0 || m > 59) {
      return null;
    }
    return h * 60 + m;
  }

  Map<String, Object> toJson() =>
      {'start': start, 'end': end, 'enabled': enabled, 'locale': locale};

  /// Missing or broken values fall back to the defaults.
  factory QuietHours.fromJson(Object? j) {
    if (j is! Map) return const QuietHours();
    return QuietHours(
      start: j['start'] is String ? j['start'] as String : '22:00',
      end: j['end'] is String ? j['end'] as String : '06:00',
      enabled: j['enabled'] is bool ? j['enabled'] as bool : true,
      locale: j['locale'] == 'en' ? 'en' : 'bn',
    );
  }

  @override
  bool operator ==(Object other) =>
      other is QuietHours &&
      other.start == start &&
      other.end == end &&
      other.enabled == enabled &&
      other.locale == locale;

  @override
  int get hashCode => Object.hash(start, end, enabled, locale);
}

/// The quiet hours mirrored in `SharedPreferences('quiet_prefs')`, or the defaults.
Future<QuietHours> readQuietHours(KeyValueStore store) async {
  try {
    final raw = await store.getString(PushStoreKeys.quietPrefs);
    return raw == null
        ? const QuietHours()
        : QuietHours.fromJson(jsonDecode(raw));
  } catch (_) {
    return const QuietHours();
  }
}

Future<void> writeQuietHours(KeyValueStore store, QuietHours q) =>
    store.setString(PushStoreKeys.quietPrefs, jsonEncode(q.toJson()));
