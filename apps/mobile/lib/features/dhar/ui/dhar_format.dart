import '../../../core/money/money_format.dart';
import '../../../l10n/gen/app_localizations.dart';
import '../domain/dhar_status.dart';

const _bnMonths = [
  'জানুয়ারি',
  'ফেব্রুয়ারি',
  'মার্চ',
  'এপ্রিল',
  'মে',
  'জুন',
  'জুলাই',
  'আগস্ট',
  'সেপ্টেম্বর',
  'অক্টোবর',
  'নভেম্বর',
  'ডিসেম্বর',
];
const _enMonths = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/// "১০ ডিসেম্বর" / "10 Dec" for a `YYYY-MM-DD` day.
String dharDateWords(String day, AppLocalizations l10n, NumeralStyle style) {
  final d = parseDay(day);
  if (d == null) return day;
  final en = l10n.localeName.startsWith('en');
  final n = '${d.day}';
  final num = !en && style == NumeralStyle.bangla ? toBanglaDigits(n) : n;
  return '$num ${(en ? _enMonths : _bnMonths)[d.month - 1]}';
}

String dharNum(int n, NumeralStyle style) =>
    style == NumeralStyle.bangla ? toBanglaDigits('$n') : '$n';

/// The due-date line of a row: "দেবে: ১০ ডিসেম্বর", or "দেওয়ার কথা ছিল: ২ নভেম্বর" when late.
String dharDueLine(
  DharEntry e,
  DharStatus status,
  AppLocalizations l10n,
  NumeralStyle style,
) {
  final due = e.dueDate;
  if (due == null) return l10n.dhar_noDue;
  final words = dharDateWords(due, l10n, style);
  final lent = e.direction == DharDirection.lent;
  if (status == DharStatus.overdue) {
    return lent ? l10n.dhar_wasDueLent(words) : l10n.dhar_wasDueBorrowed(words);
  }
  return lent ? l10n.dhar_dueLent(words) : l10n.dhar_dueBorrowed(words);
}

/// "৫ দিন বাকি" / "৩ দিন দেরি" / "আজই দেওয়ার দিন"; null with no due date or once settled.
String? dharDaysWords(
  DharEntry e,
  DateTime today,
  AppLocalizations l10n,
  NumeralStyle style,
) {
  final due = e.dueDate;
  if (due == null || e.remainingPaisa <= 0) return null;
  final d = daysUntil(due, today);
  if (d == 0) return l10n.dhar_dueToday;
  return d > 0
      ? l10n.dhar_daysLeft(dharNum(d, style))
      : l10n.dhar_daysLate(dharNum(-d, style));
}
