import 'package:amar_poribar/features/dhar/state/dhar_providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// "Today" of the Dhar board: 11 November 2026 (so 2 November is 9 days late).
final dharBoardToday = DateTime.utc(2026, 11, 11);

DharEntry dharEntry(
  String id,
  String name,
  int taka, {
  DharDirection direction = DharDirection.lent,
  String? due,
  int paidTaka = 0,
  String? settledAt,
}) =>
    DharEntry(
      id: id,
      direction: direction,
      personName: name,
      amountPaisa: taka * 100,
      date: '2026-10-01',
      dueDate: due,
      createdBy: 'u1',
      settledAt: settledAt,
      repayments: [
        if (paidTaka > 0)
          DharRepayment(
            id: 'p$id',
            amountPaisa: paidTaka * 100,
            date: '2026-10-20',
          ),
      ],
    );

/// Board: Dhar.dc.html. Total to get 22,000 = 12,000 + 8,000 + 2,000 left of 4,000.
List<DharEntry> dharBoardEntries() => [
      dharEntry('d1', 'রফিক ভাই', 12000, due: '2026-12-10'),
      dharEntry('d2', 'করিম চাচা', 8000, due: '2026-11-02'),
      dharEntry('d3', 'সালমা খালা', 4000, paidTaka: 2000),
      dharEntry(
        'd4',
        'জামাল',
        5000,
        direction: DharDirection.borrowed,
        due: '2026-11-20',
      ),
    ];

List<Override> dharOverrides(FakeDharRepository repo) => [
      dharRepositoryProvider.overrideWithValue(repo),
      dharTodayProvider.overrideWithValue(dharBoardToday),
    ];
