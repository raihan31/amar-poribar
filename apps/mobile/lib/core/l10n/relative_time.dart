import 'package:flutter/widgets.dart';

import '../money/money_format.dart' show toBanglaDigits;

/// "Last seen" in words, never an exact time (DEC-15, FR-PRES-01).
///
/// Days are counted on the Asia/Dhaka calendar (UTC+6, no daylight saving):
/// - under 5 minutes: "এইমাত্র" / "just now"
/// - earlier today, by part of the day: "আজ সকালে" (before 12), "আজ দুপুরে" (12–15),
///   "আজ বিকেলে" (15–18), "আজ সন্ধ্যায়" (18–20), "আজ রাতে" (from 20)
/// - the day before: "গতকাল" / "yesterday"
/// - 2–6 days: "৩ দিন আগে" / "3 days ago"
/// - 7–29 days: "২ সপ্তাহ আগে" / "2 weeks ago"
/// - 30 days or more: "অনেক দিন আগে" / "a long time ago"
///
/// [now] defaults to the current time (tests pass a fixed one). A [seen] in the future counts
/// as "just now".
String lastSeenWords(DateTime seen, Locale locale, {DateTime? now}) {
  final bn = locale.languageCode != 'en';
  final n = _dhaka(now ?? DateTime.now());
  final s = _dhaka(seen);
  if (n.difference(s) < const Duration(minutes: 5)) {
    return bn ? 'এইমাত্র' : 'just now';
  }
  final days = DateTime.utc(n.year, n.month, n.day)
      .difference(DateTime.utc(s.year, s.month, s.day))
      .inDays;
  if (days <= 0) return _partOfToday(s.hour, bn);
  if (days == 1) return bn ? 'গতকাল' : 'yesterday';
  if (days < 7) return bn ? '${_num(days)} দিন আগে' : '$days days ago';
  if (days < 30) {
    final w = days ~/ 7;
    return bn
        ? '${_num(w)} সপ্তাহ আগে'
        : (w == 1 ? '1 week ago' : '$w weeks ago');
  }
  return bn ? 'অনেক দিন আগে' : 'a long time ago';
}

/// Words for the server's `lastSeenBucket` (`GET /v1/families/:id/presence`). Null for
/// `earlier` and unknown buckets: nothing is shown, the same as for a hidden user.
String? lastSeenBucketWords(String bucket, Locale locale) {
  final bn = locale.languageCode != 'en';
  return switch (bucket) {
    'now' => bn ? 'এইমাত্র' : 'just now',
    'today_morning' => bn ? 'আজ সকালে' : 'this morning',
    'today_noon' => bn ? 'আজ দুপুরে' : 'this afternoon',
    'today_evening' => bn ? 'আজ সন্ধ্যায়' : 'this evening',
    'yesterday' => bn ? 'গতকাল' : 'yesterday',
    _ => null,
  };
}

DateTime _dhaka(DateTime t) => t.toUtc().add(const Duration(hours: 6));

String _num(int n) => toBanglaDigits('$n');

String _partOfToday(int hour, bool bn) {
  if (hour < 12) return bn ? 'আজ সকালে' : 'this morning';
  if (hour < 15) return bn ? 'আজ দুপুরে' : 'this afternoon';
  if (hour < 18) return bn ? 'আজ বিকেলে' : 'this afternoon';
  if (hour < 20) return bn ? 'আজ সন্ধ্যায়' : 'this evening';
  return bn ? 'আজ রাতে' : 'tonight';
}
