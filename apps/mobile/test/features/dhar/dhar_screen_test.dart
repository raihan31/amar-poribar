import 'package:amar_poribar/features/dhar/state/dhar_providers.dart';
import 'package:amar_poribar/features/dhar/ui/dhar_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/pump_app.dart';
import 'dhar_fixtures.dart';

Future<void> _settle(WidgetTester t) async {
  await t.pump();
  await t.pump(const Duration(milliseconds: 500));
}

void main() {
  testWidgets('board: tabs, total, rows with words and chips', (t) async {
    final repo = FakeDharRepository(entries: dharBoardEntries());
    await pumpApp(t, const DharScreen(), overrides: dharOverrides(repo));
    await _settle(t);
    expect(find.text('ধার'), findsOneWidget);
    expect(find.text('✓ আমি পাব'), findsOneWidget);
    expect(find.text('আমি দেব'), findsOneWidget);
    expect(find.text('মোট পাব'), findsOneWidget);
    expect(find.text('৳ ২২,০০০'), findsOneWidget);
    expect(find.text('রফিক ভাই'), findsOneWidget);
    expect(find.text('দেবে: ১০ ডিসেম্বর'), findsOneWidget);
    expect(find.text('বাকি আছে'), findsOneWidget);
    expect(find.text('করিম চাচা'), findsOneWidget);
    expect(find.text('দেওয়ার কথা ছিল: ২ নভেম্বর'), findsOneWidget);
    expect(find.text('৯ দিন দেরি'), findsOneWidget);
    expect(find.text('অর্ধেক পেয়েছি'), findsOneWidget);
    expect(find.text('৳ ২,০০০'), findsOneWidget);
    expect(find.text('ফেরত পেয়েছি'), findsOneWidget);
    expect(find.text('নতুন ধার'), findsOneWidget);
    // A borrowed entry is not on this tab.
    expect(find.text('জামাল'), findsNothing);
    // Status chips carry an icon next to the word.
    expect(find.byIcon(Icons.error), findsOneWidget);
    expect(find.byIcon(Icons.check_circle), findsOneWidget);
    expect(find.byIcon(Icons.info_outline), findsOneWidget);
    expect(
      t.getSize(find.byKey(const Key('dhar-settle'))).height,
      greaterThanOrEqualTo(DharScreen.buttonHeight),
    );
  });

  testWidgets('the second tab shows what I will give', (t) async {
    final repo = FakeDharRepository(entries: dharBoardEntries());
    await pumpApp(t, const DharScreen(), overrides: dharOverrides(repo));
    await _settle(t);
    await t.tap(find.byKey(const Key('dhar-tab-borrowed')));
    await _settle(t);
    expect(find.text('মোট দেব'), findsOneWidget);
    expect(find.text('জামাল'), findsOneWidget);
    expect(find.text('৯ দিন বাকি'), findsNothing);
    expect(find.text('দিতে হবে: ২০ নভেম্বর'), findsOneWidget);
    expect(find.text('রফিক ভাই'), findsNothing);
    expect(find.text('ফেরত দিয়েছি'), findsOneWidget);
  });

  testWidgets('"ফেরত পেয়েছি" settles the chosen row in one tap', (t) async {
    final repo = FakeDharRepository(entries: dharBoardEntries());
    await pumpApp(t, const DharScreen(), overrides: dharOverrides(repo));
    await _settle(t);
    await t.tap(find.byKey(const ValueKey('dhar-row-d2')));
    await _settle(t);
    await t.tap(find.byKey(const Key('dhar-settle')));
    await _settle(t);
    final d2 = repo.entries.firstWhere((e) => e.id == 'd2');
    expect(d2.remainingPaisa, 0);
    expect(d2.repayments.single.amountPaisa, 800000);
    expect(d2.settledAt, isNotNull);
    expect(find.text('৳ ১৪,০০০'), findsOneWidget);
    expect(find.text('মিটে গেছে'), findsOneWidget);
  });

  testWidgets('partial repayment with the keypad', (t) async {
    final repo = FakeDharRepository(entries: dharBoardEntries());
    await pumpApp(t, const DharScreen(), overrides: dharOverrides(repo));
    await _settle(t);
    await t.tap(find.byKey(const ValueKey('dhar-row-d1')));
    await _settle(t);
    await t.tap(find.byKey(const Key('dhar-part')));
    await _settle(t);
    for (final k in ['key_5', 'key_0', 'key_0', 'key_0']) {
      await t.ensureVisible(find.byKey(Key(k)));
      await t.tap(find.byKey(Key(k)));
      await t.pump();
    }
    expect(find.text('৳ ৫,০০০'), findsWidgets);
    await t.ensureVisible(find.byKey(const Key('dhar-repay-save')));
    await t.tap(find.byKey(const Key('dhar-repay-save')));
    await _settle(t);
    final d1 = repo.entries.firstWhere((e) => e.id == 'd1');
    expect(d1.paidPaisa, 500000);
    expect(d1.remainingPaisa, 700000);
    expect(find.text('অর্ধেক পেয়েছি'), findsNWidgets(2));
  });

  testWidgets('a repayment above what is left is refused in words', (t) async {
    final repo = FakeDharRepository(entries: dharBoardEntries());
    await pumpApp(t, const DharScreen(), overrides: dharOverrides(repo));
    await _settle(t);
    await t.tap(find.byKey(const ValueKey('dhar-row-d3')));
    await _settle(t);
    await t.tap(find.byKey(const Key('dhar-part')));
    await _settle(t);
    for (final k in ['key_3', 'key_0', 'key_0', 'key_0']) {
      await t.ensureVisible(find.byKey(Key(k)));
      await t.tap(find.byKey(Key(k)));
      await t.pump();
    }
    expect(find.byKey(const Key('dhar-repay-over')), findsOneWidget);
    final save = t.widget<InkWell>(
      find.descendant(
        of: find.byKey(const Key('dhar-repay-save')),
        matching: find.byType(InkWell),
      ),
    );
    expect(save.onTap, isNull);
  });

  testWidgets('new dhar: name, amount, due in 15 days, private', (t) async {
    final repo = FakeDharRepository();
    await pumpApp(t, const DharScreen(), overrides: dharOverrides(repo));
    await _settle(t);
    expect(
      find.text('কারও কাছে পাওনা নেই। নিচে নতুন ধার লিখুন।'),
      findsOneWidget,
    );
    await t.tap(find.byKey(const Key('dhar-new')));
    await _settle(t);
    await t.enterText(find.byKey(const Key('dhar-name')), 'নাসির');
    for (final k in ['key_1', 'key_5', 'key_0', 'key_0']) {
      await t.ensureVisible(find.byKey(Key(k)));
      await t.tap(find.byKey(Key(k)));
      await t.pump();
    }
    await t.ensureVisible(find.byKey(const ValueKey('dhar-due-15')));
    await t.tap(find.byKey(const ValueKey('dhar-due-15')));
    await t.pump();
    await t.ensureVisible(find.byKey(const Key('dhar-private')));
    await t.tap(find.byKey(const Key('dhar-private')));
    await t.pump();
    await t.ensureVisible(find.byKey(const Key('dhar-save')));
    await t.tap(find.byKey(const Key('dhar-save')));
    await _settle(t);
    final e = repo.entries.single;
    expect(e.personName, 'নাসির');
    expect(e.amountPaisa, 150000);
    expect(e.direction, DharDirection.lent);
    expect(e.dueDate, '2026-11-26');
    expect(e.isPrivate, isTrue);
    expect(find.text('নাসির'), findsOneWidget);
    expect(find.text('৳ ১,৫০০'), findsWidgets);
  });

  testWidgets('a failed write shows words, not a crash', (t) async {
    final repo = FakeDharRepository(entries: dharBoardEntries())
      ..error = Exception('offline');
    await pumpApp(t, const DharScreen(), overrides: dharOverrides(repo));
    await _settle(t);
    await t.tap(find.byKey(const Key('dhar-settle')));
    await _settle(t);
    expect(find.byKey(const Key('dhar-message')), findsOneWidget);
  });
}
