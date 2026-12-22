import 'package:amar_poribar/core/l10n/relative_time.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

const _bn = Locale('bn');
const _en = Locale('en');

/// 2026-11-09 16:00 in Dhaka.
final _now = DateTime.utc(2026, 11, 9, 10);

DateTime _ago(Duration d) => _now.subtract(d);

void main() {
  group('lastSeenWords', () {
    test('Bangla uses Bangla numerals', () {
      final three =
          lastSeenWords(_ago(const Duration(days: 3)), _bn, now: _now);
      final two = lastSeenWords(_ago(const Duration(days: 14)), _bn, now: _now);
      expect(three, '৩ দিন আগে');
      expect(two, '২ সপ্তাহ আগে');
    });

    test('English', () {
      final cases = <Duration, String>{
        const Duration(minutes: 1): 'just now',
        const Duration(hours: 7): 'this morning', // 09:00 Dhaka
        const Duration(days: 1): 'yesterday',
        const Duration(days: 3): '3 days ago',
        const Duration(days: 7): '1 week ago',
        const Duration(days: 21): '3 weeks ago',
        const Duration(days: 45): 'a long time ago',
      };
      cases.forEach((d, words) {
        expect(lastSeenWords(_ago(d), _en, now: _now), words, reason: '$d');
      });
    });

    test('a time in the future counts as just now', () {
      expect(
        lastSeenWords(_now.add(const Duration(hours: 1)), _bn, now: _now),
        'এইমাত্র',
      );
    });

    test('days follow the Dhaka calendar, not UTC', () {
      // 2026-11-09 00:30 Dhaka is still 2026-11-08 in UTC.
      final earlyMorning = DateTime.utc(2026, 11, 8, 18, 30);
      expect(lastSeenWords(earlyMorning, _bn, now: _now), 'আজ সকালে');
    });
  });

  group('lastSeenBucketWords', () {
    test('maps every server bucket', () {
      expect(lastSeenBucketWords('now', _bn), 'এইমাত্র');
      expect(lastSeenBucketWords('today_morning', _bn), 'আজ সকালে');
      expect(lastSeenBucketWords('today_noon', _bn), 'আজ দুপুরে');
      expect(lastSeenBucketWords('today_evening', _bn), 'আজ সন্ধ্যায়');
      expect(lastSeenBucketWords('yesterday', _bn), 'গতকাল');
      expect(lastSeenBucketWords('yesterday', _en), 'yesterday');
    });

    test('earlier and unknown buckets show nothing', () {
      expect(lastSeenBucketWords('earlier', _bn), isNull);
      expect(lastSeenBucketWords('whatever', _bn), isNull);
    });
  });
}
