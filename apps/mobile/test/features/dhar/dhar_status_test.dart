import 'package:amar_poribar/features/dhar/domain/dhar_status.dart';
import 'package:flutter_test/flutter_test.dart';

import 'dhar_fixtures.dart';

void main() {
  final today = DateTime.utc(2026, 11, 11);

  // amount taka, paid taka, due, settledAt -> status
  final table = <(String, DharEntry, DharStatus)>[
    ('no payment, no due date', dharEntry('a', 'ক', 100), DharStatus.open),
    (
      'no payment, due in future',
      dharEntry('a', 'ক', 100, due: '2026-11-12'),
      DharStatus.open
    ),
    (
      'no payment, due today is not late',
      dharEntry('a', 'ক', 100, due: '2026-11-11'),
      DharStatus.open
    ),
    (
      'no payment, due yesterday',
      dharEntry('a', 'ক', 100, due: '2026-11-10'),
      DharStatus.overdue
    ),
    (
      'some paid, no due date',
      dharEntry('a', 'ক', 100, paidTaka: 40),
      DharStatus.partlyPaid
    ),
    (
      'some paid, due in future',
      dharEntry('a', 'ক', 100, paidTaka: 40, due: '2026-12-01'),
      DharStatus.partlyPaid
    ),
    (
      'some paid, late: overdue wins',
      dharEntry('a', 'ক', 100, paidTaka: 40, due: '2026-11-01'),
      DharStatus.overdue
    ),
    (
      'all paid',
      dharEntry('a', 'ক', 100, paidTaka: 100, due: '2026-11-01'),
      DharStatus.settled
    ),
    (
      'settledAt set, late: settled wins',
      dharEntry('a', 'ক', 100, due: '2026-11-01', settledAt: '2026-11-05'),
      DharStatus.settled
    ),
  ];

  for (final (name, e, want) in table) {
    test('status: $name', () => expect(dharStatus(e, today), want));
  }

  test('remaining and totals ignore settled entries', () {
    final a = dharEntry('a', 'ক', 100, paidTaka: 30);
    final b = dharEntry('b', 'খ', 50, settledAt: '2026-11-05');
    final c = dharEntry('c', 'গ', 70, direction: DharDirection.borrowed);
    expect(a.remainingPaisa, 7000);
    expect(b.remainingPaisa, 0);
    expect(dharTotal([a, b, c], DharDirection.lent), 7000);
    expect(dharTotal([a, b, c], DharDirection.borrowed), 7000);
  });

  test('days until counts whole days both ways', () {
    expect(daysUntil('2026-11-16', today), 5);
    expect(daysUntil('2026-11-08', today), -3);
    expect(daysUntil('2026-11-11', today), 0);
  });

  test('reminders: due day and 3 days before, only those still ahead', () {
    final e = dharEntry('a', 'ক', 100, due: '2026-11-14');
    expect(dharReminderDays(e, today), ['2026-11-11', '2026-11-14']);
    expect(
      dharReminderDays(e, DateTime.utc(2026, 11, 12)),
      ['2026-11-14'],
    );
    expect(dharReminderDays(e, DateTime.utc(2026, 11, 15)), isEmpty);
    expect(
      dharReminderDays(dharEntry('a', 'ক', 100), today),
      isEmpty,
    );
  });

  test('wire shape round trips; server direction words are accepted', () {
    final e = DharEntry.fromJson({
      'id': 'x',
      'direction': 'to_give',
      'personName': 'রফিক',
      'personPhone': null,
      'amountPaisa': 500000,
      'date': '2026-10-01',
      'dueDate': '2026-12-10',
      'note': null,
      'isPrivate': true,
      'settledAt': null,
      'repayments': [
        {'id': 'r', 'amountPaisa': 100000, 'date': '2026-10-05'},
      ],
    })!;
    expect(e.direction, DharDirection.borrowed);
    expect(e.isPrivate, isTrue);
    expect(e.remainingPaisa, 400000);
    expect(DharEntry.fromJson(e.toJson())!.toJson(), e.toJson());
    expect(DharEntry.fromJson({'id': 'x'}), isNull);
  });
}
