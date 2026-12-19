import 'package:amar_poribar/features/budgets/data/festival_repository.dart';
import 'package:amar_poribar/features/budgets/state/budget_providers.dart';
import 'package:amar_poribar/features/budgets/ui/festival_new_screen.dart';
import 'package:amar_poribar/features/home/state/home_providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/pump_app.dart';

List<Override> _over(FakeFestivalRepository repo, {DateTime? picks}) => [
      festivalRepositoryProvider.overrideWithValue(repo),
      homeClockProvider.overrideWithValue(() => DateTime.utc(2027, 6, 15, 4)),
      festivalDatePickerProvider.overrideWithValue(
        (context, initial, first, last) async => picks,
      ),
    ];

Future<void> _settle(WidgetTester t) async {
  await t.pump();
  await t.pump(const Duration(milliseconds: 50));
}

void main() {
  test('split always sums to the total', () {
    for (final total in [5000000, 123456, 99, 0, 1000000000]) {
      expect(suggestSplit(total).fold(0, (a, b) => a + b), total);
    }
    expect(suggestSplit(5000000), [2500000, 1250000, 800000, 450000]);
  });

  testWidgets('default screen: split matches, steppers change the rest', (
    t,
  ) async {
    final repo = FakeFestivalRepository();
    await pumpApp(t, const FestivalNewScreen(), overrides: _over(repo));
    await _settle(t);
    expect(find.text('উৎসবের বাজেট'), findsOneWidget);
    expect(find.text('৳ ৫০,০০০'), findsOneWidget);
    expect(find.text('মোট মিলেছে · বাকি ৳ ০'), findsOneWidget);
    expect(find.text('১৫ জুন'), findsOneWidget);
    expect(find.text('২০ জুন'), findsOneWidget);

    await t.tap(find.byKey(const ValueKey('fest-split-0-more')));
    await _settle(t);
    expect(find.text('৳ ৫০০ বেশি হয়ে গেছে'), findsOneWidget);
    expect(find.text('৳ ২৫,৫০০'), findsOneWidget);
    await t.tap(find.byKey(const ValueKey('fest-split-3-less')));
    await _settle(t);
    expect(find.text('মোট মিলেছে · বাকি ৳ ০'), findsOneWidget);
    expect(find.text('৳ ৪,০০০'), findsOneWidget);
  });

  testWidgets('end before start is blocked with a message', (t) async {
    final repo = FakeFestivalRepository();
    await pumpApp(
      t,
      const FestivalNewScreen(),
      overrides: _over(repo, picks: DateTime.utc(2027, 6, 10)),
    );
    await _settle(t);
    await t.tap(find.byKey(const ValueKey('fest-end')));
    await _settle(t);
    expect(find.text('শেষের দিন শুরুর আগে হতে পারে না'), findsOneWidget);
    await t.tap(find.text('বাজেট রাখুন'));
    await _settle(t);
    expect(repo.saved, isEmpty);
  });

  testWidgets('save sends the contract and the card is listed', (t) async {
    final repo = FakeFestivalRepository();
    await pumpApp(t, const FestivalNewScreen(), overrides: _over(repo));
    await _settle(t);
    await t.tap(find.text('বাজেট রাখুন'));
    await _settle(t);
    expect(repo.saved, hasLength(1));
    expect(repo.saved.first.toJson(), {
      'name': 'ঈদুল আযহা',
      'startsOn': '2027-06-15',
      'endsOn': '2027-06-20',
      'limitPaisa': 5000000,
    });
    expect(await repo.list(), hasLength(1));
  });

  testWidgets('a failed save shows a message and keeps the form', (t) async {
    final repo = FakeFestivalRepository(fail: true);
    await pumpApp(t, const FestivalNewScreen(), overrides: _over(repo));
    await _settle(t);
    await t.tap(find.text('বাজেট রাখুন'));
    await _settle(t);
    expect(
      find.text('বাজেট রাখা গেল না। আবার চেষ্টা করুন।'),
      findsOneWidget,
    );
  });
}
