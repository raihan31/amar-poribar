/// Dhar entries and the status derived from them (FR-LEND-01..03, AC-41 client logic).
///
/// Wire shape (T-MOB-66):
/// `{id,direction,personName,personPhone,amountPaisa,date,dueDate,note,isPrivate,settledAt,
/// repayments:[{id,amountPaisa,date}]}`. Money is integer paisa; dates are `YYYY-MM-DD`.
library;

/// `lent` = আমি পাব (I will receive), `borrowed` = আমি দেব (I will give).
enum DharDirection {
  lent,
  borrowed;

  static DharDirection? parse(Object? v) => switch (v) {
        'lent' || 'to_receive' => DharDirection.lent,
        'borrowed' || 'to_give' => DharDirection.borrowed,
        _ => null,
      };
}

/// Derived status. Never stored; word and icon are shown, never colour alone.
enum DharStatus { open, partlyPaid, settled, overdue }

class DharRepayment {
  const DharRepayment({
    required this.id,
    required this.amountPaisa,
    required this.date,
  });

  final String id;
  final int amountPaisa;
  final String date;

  static DharRepayment? fromJson(Object? j) {
    if (j is! Map) return null;
    final id = j['id'];
    final amount = j['amountPaisa'];
    final date = j['date'] ?? j['paidOn'];
    if (id is! String || amount is! num || date is! String) return null;
    return DharRepayment(
      id: id,
      amountPaisa: amount.toInt(),
      date: date.length >= 10 ? date.substring(0, 10) : date,
    );
  }

  Map<String, Object?> toJson() =>
      {'id': id, 'amountPaisa': amountPaisa, 'date': date};
}

class DharEntry {
  const DharEntry({
    required this.id,
    required this.direction,
    required this.personName,
    this.personPhone,
    required this.amountPaisa,
    required this.date,
    this.dueDate,
    this.note,
    this.isPrivate = false,
    this.createdBy = '',
    this.settledAt,
    this.repayments = const [],
    this.updatedAt = '1970-01-01T00:00:00.000Z',
  });

  final String id;
  final DharDirection direction;
  final String personName;
  final String? personPhone;
  final int amountPaisa;
  final String date;
  final String? dueDate;
  final String? note;
  final bool isPrivate;
  final String createdBy;
  final String? settledAt;
  final List<DharRepayment> repayments;
  final String updatedAt;

  int get paidPaisa => repayments.fold(0, (a, r) => a + r.amountPaisa);

  /// What is still to be paid; 0 once settled.
  int get remainingPaisa {
    if (settledAt != null) return 0;
    final left = amountPaisa - paidPaisa;
    return left < 0 ? 0 : left;
  }

  DharStatus status(DateTime today) => dharStatus(this, today);

  DharEntry copyWith({
    List<DharRepayment>? repayments,
    String? settledAt,
    String? updatedAt,
  }) =>
      DharEntry(
        id: id,
        direction: direction,
        personName: personName,
        personPhone: personPhone,
        amountPaisa: amountPaisa,
        date: date,
        dueDate: dueDate,
        note: note,
        isPrivate: isPrivate,
        createdBy: createdBy,
        settledAt: settledAt ?? this.settledAt,
        repayments: repayments ?? this.repayments,
        updatedAt: updatedAt ?? this.updatedAt,
      );

  static DharEntry? fromJson(Object? j) {
    if (j is! Map) return null;
    final id = j['id'];
    final dir = DharDirection.parse(j['direction']);
    final name = j['personName'];
    final amount = j['amountPaisa'];
    final date = j['date'];
    if (id is! String ||
        dir == null ||
        name is! String ||
        amount is! num ||
        date is! String) {
      return null;
    }
    String? str(Object? v) => v is String && v.isNotEmpty ? v : null;
    String? day(Object? v) {
      final s = str(v);
      return s == null ? null : (s.length >= 10 ? s.substring(0, 10) : s);
    }

    return DharEntry(
      id: id,
      direction: dir,
      personName: name,
      personPhone: str(j['personPhone']),
      amountPaisa: amount.toInt(),
      date: day(date)!,
      dueDate: day(j['dueDate']),
      note: str(j['note']),
      isPrivate: j['isPrivate'] == true,
      createdBy: str(j['createdBy']) ?? '',
      settledAt: str(j['settledAt']),
      repayments: [
        if (j['repayments'] is List)
          for (final r in j['repayments'] as List)
            if (DharRepayment.fromJson(r) case final x?) x,
      ],
      updatedAt: str(j['updatedAt']) ?? '1970-01-01T00:00:00.000Z',
    );
  }

  Map<String, Object?> toJson() => {
        'id': id,
        'direction': direction.name,
        'personName': personName,
        'personPhone': personPhone,
        'amountPaisa': amountPaisa,
        'date': date,
        'dueDate': dueDate,
        'note': note,
        'isPrivate': isPrivate,
        'settledAt': settledAt,
        'repayments': [for (final r in repayments) r.toJson()],
      };
}

/// Calendar day of [d] as `YYYY-MM-DD` (no time zone shifting; callers pass Asia/Dhaka days).
String dayKey(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

DateTime? parseDay(String? s) {
  if (s == null || s.length < 10) return null;
  final y = int.tryParse(s.substring(0, 4));
  final m = int.tryParse(s.substring(5, 7));
  final d = int.tryParse(s.substring(8, 10));
  if (y == null || m == null || d == null) return null;
  return DateTime.utc(y, m, d);
}

/// Whole days from [today] to [due]: positive = days left, negative = days late.
int daysUntil(String due, DateTime today) {
  final d = parseDay(due);
  if (d == null) return 0;
  final t = DateTime.utc(today.year, today.month, today.day);
  return d.difference(t).inDays;
}

/// The status of [e] on the calendar day [today]:
/// settled (settledAt set or nothing left) beats overdue (due date before today with money
/// left) beats partly paid (some money back) beats open.
DharStatus dharStatus(DharEntry e, DateTime today) {
  if (e.settledAt != null || e.remainingPaisa <= 0) return DharStatus.settled;
  final due = e.dueDate;
  if (due != null && daysUntil(due, today) < 0) return DharStatus.overdue;
  if (e.paidPaisa > 0) return DharStatus.partlyPaid;
  return DharStatus.open;
}

/// Days before the due date when a reminder fires (FR-LEND-03): the day itself and 3 days before.
const List<int> kDharReminderDaysBefore = [3, 0];

/// Reminder days (`YYYY-MM-DD`) that are still ahead of [today] for an open entry.
List<String> dharReminderDays(DharEntry e, DateTime today) {
  final due = parseDay(e.dueDate);
  if (due == null || e.remainingPaisa <= 0) return const [];
  final t = DateTime.utc(today.year, today.month, today.day);
  return [
    for (final n in kDharReminderDaysBefore)
      if (!due.subtract(Duration(days: n)).isBefore(t))
        dayKey(due.subtract(Duration(days: n))),
  ];
}

/// Total still to be received (lent) or given (borrowed) over [entries].
int dharTotal(Iterable<DharEntry> entries, DharDirection d) => entries
    .where((e) => e.direction == d)
    .fold(0, (a, e) => a + e.remainingPaisa);
