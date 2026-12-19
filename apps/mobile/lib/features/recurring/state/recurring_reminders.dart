import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:timezone/data/latest.dart' as tzdata;
import 'package:timezone/timezone.dart' as tz;

import '../../../core/push/notification_channels.dart';
import '../data/recurring_repository.dart';

const recurringReminderBaseId = 3000;
const _maxReminders = 64;

/// The next moment (UTC) to remind about [t]: 09:00 Asia/Dhaka, [RecurringTemplate.remindDaysBefore]
/// days before the due day. Short months use their last day. Null when nothing is left.
DateTime? nextRecurringReminder(RecurringTemplate t, DateTime nowUtc) {
  if (!t.active) return null;
  final dhaka = nowUtc.toUtc().add(const Duration(hours: 6));
  for (var m = 0; m < 3; m++) {
    final first = DateTime.utc(dhaka.year, dhaka.month + m, 1);
    final last = DateTime.utc(first.year, first.month + 1, 0).day;
    final day = t.dayOfMonth > last ? last : t.dayOfMonth;
    final due = DateTime.utc(first.year, first.month, day);
    final dueText = '${due.year.toString().padLeft(4, '0')}-'
        '${due.month.toString().padLeft(2, '0')}-${due.day.toString().padLeft(2, '0')}';
    if (t.endsOn != null && dueText.compareTo(t.endsOn!) > 0) return null;
    if (dueText.compareTo(t.startsOn) < 0) continue;
    final at = due
        .subtract(Duration(days: t.remindDaysBefore))
        .add(const Duration(hours: 9));
    if (at.isAfter(dhaka)) return at.subtract(const Duration(hours: 6));
  }
  return null;
}

/// What the scheduler needs from the phone. Tests use a fake.
abstract class RecurringReminderGateway {
  Future<void> scheduleOnce({
    required int id,
    required String title,
    required String body,
    required DateTime whenUtc,
  });

  Future<void> cancel(int id);
}

class LocalRecurringReminderGateway implements RecurringReminderGateway {
  LocalRecurringReminderGateway([FlutterLocalNotificationsPlugin? plugin])
      : _plugin = plugin ?? FlutterLocalNotificationsPlugin();

  final FlutterLocalNotificationsPlugin _plugin;
  static bool _zonesReady = false;

  @override
  Future<void> scheduleOnce({
    required int id,
    required String title,
    required String body,
    required DateTime whenUtc,
  }) async {
    if (!_zonesReady) {
      tzdata.initializeTimeZones();
      _zonesReady = true;
    }
    await _plugin.zonedSchedule(
      id,
      title,
      body,
      tz.TZDateTime.from(whenUtc, tz.getLocation('Asia/Dhaka')),
      const NotificationDetails(
        android: AndroidNotificationDetails(
          ChannelIds.reminders,
          ChannelIds.reminders,
        ),
      ),
      androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
      uiLocalNotificationDateInterpretation:
          UILocalNotificationDateInterpretation.absoluteTime,
      payload: 'recurring',
    );
  }

  @override
  Future<void> cancel(int id) => _plugin.cancel(id);
}

/// Local fallback for bill reminders (FR-NOT-03), used only when push is unavailable. Run it
/// again whenever the templates change: it replaces what it scheduled before.
class RecurringReminderScheduler {
  RecurringReminderScheduler(this.gateway);

  final RecurringReminderGateway gateway;

  int _scheduled = 0;

  Future<int> sync(
    List<RecurringTemplate> templates, {
    required bool pushAvailable,
    required DateTime nowUtc,

    /// Title and body of the notification for one template.
    required ({String title, String body}) Function(RecurringTemplate t) text,
  }) async {
    for (var i = 0; i < _scheduled; i++) {
      await gateway.cancel(recurringReminderBaseId + i);
    }
    _scheduled = 0;
    if (pushAvailable) return 0;
    var n = 0;
    for (final t in templates) {
      if (n >= _maxReminders) break;
      final at = nextRecurringReminder(t, nowUtc);
      if (at == null) continue;
      final s = text(t);
      await gateway.scheduleOnce(
        id: recurringReminderBaseId + n,
        title: s.title,
        body: s.body,
        whenUtc: at,
      );
      n++;
    }
    _scheduled = n;
    return n;
  }
}
