import 'package:amar_poribar/domain/models/role.dart';
import 'package:amar_poribar/features/accounts/data/account_repository.dart';
import 'package:amar_poribar/features/accounts/state/account_providers.dart';
import 'package:amar_poribar/features/family/state/family_providers.dart';
import 'package:amar_poribar/features/home/state/home_providers.dart';
import 'package:amar_poribar/features/recurring/data/recurring_repository.dart';
import 'package:amar_poribar/features/recurring/state/recurring_providers.dart';
import 'package:amar_poribar/features/recurring/state/recurring_reminders.dart';
import 'package:amar_poribar/features/recurring/ui/recurring_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/pump_app.dart';

const rent = RecurringTemplate(
  id: 'r1',
  name: 'বাসা ভাড়া',
  amountPaisa: 1200000,
  accountId: 'a-cash',
  dayOfMonth: 5,
  startsOn: '2026-01-01',
);
const helper = RecurringTemplate(
  id: 'r2',
  name: 'সাহায্যকারীর বেতন',
  amountPaisa: 400000,
  dayOfMonth: 1,
  startsOn: '2026-01-01',
);

class _Gateway implements RecurringReminderGateway {
  final calls = <String>[];

  @override
  Future<void> scheduleOnce({
    required int id,
    required String title,
    required String body,
    required DateTime whenUtc,
  }) async =>
      calls.add('schedule $id $body');

  @override
  Future<void> cancel(int id) async => calls.add('cancel $id');
}

FakeRecurringRepository _repo() => FakeRecurringRepository(
      templates: [rent, helper],
      drafts: [const RecurringDraft(rent, '2026-11-05')],
    );

List<Override> _over(
  FakeRecurringRepository repo, {
  FamilyRole role = FamilyRole.owner,
  RecurringReminderGateway? gateway,
}) =>
    [
      recurringRepositoryProvider.overrideWithValue(repo),
      currentRoleProvider.overrideWithValue(role),
      homeClockProvider.overrideWithValue(() => DateTime.utc(2026, 11, 5, 4)),
      accountsProvider.overrideWith(
        (ref) => Stream.value(const [
          Account(id: 'a-cash', name: 'ক্যাশ', type: 'cash'),
        ]),
      ),
      if (gateway != null)
        recurringReminderGatewayProvider.overrideWithValue(gateway),
    ];

Future<void> _settle(WidgetTester t) async {
  await t.pump();
  await t.pump(const Duration(milliseconds: 50));
  await t.pump(const Duration(milliseconds: 50));
  await t
      .pump(const Duration(milliseconds: 400)); // a sheet finishes sliding up
}

void main() {
  testWidgets('lists templates with day words, amount and remind chip', (
    t,
  ) async {
    await pumpApp(t, const RecurringScreen(), overrides: _over(_repo()));
    await _settle(t);
    expect(find.text('প্রতি মাসের খরচ'), findsOneWidget);
    expect(find.text('প্রতি মাসের ৫ তারিখ'), findsOneWidget);
    expect(find.text('প্রতি মাসের ১ তারিখ'), findsOneWidget);
    expect(find.text('৳ ১২,০০০'), findsOneWidget);
    expect(find.text('২ দিন আগে মনে করান'), findsNWidgets(2));
    expect(find.text('বাসা ভাড়া ৳ ১২,০০০ দেওয়া হয়েছে?'), findsOneWidget);
    expect(find.text('আজ ৫ তারিখ · ক্যাশ থেকে'), findsOneWidget);
  });

  testWidgets('tick adds one transaction, even on a double tap', (t) async {
    final repo = _repo();
    await pumpApp(t, const RecurringScreen(), overrides: _over(repo));
    await _settle(t);
    final yes = find.byKey(const ValueKey('rec-yes-r1'));
    await t.tap(yes);
    await t.tap(yes, warnIfMissed: false);
    await _settle(t);
    expect(repo.confirmed, hasLength(1));
    expect(find.byKey(const ValueKey('rec-draft-r1')), findsNothing);
  });

  testWidgets('already confirmed on the server: the card goes away', (t) async {
    await pumpApp(
      t,
      const RecurringScreen(),
      overrides: _over(
        FakeRecurringRepository(
          templates: [rent],
          drafts: [const RecurringDraft(rent, '2026-11-05')],
        )..confirmed.add(const RecurringDraft(rent, '2026-11-05')),
      ),
    );
    await _settle(t);
    await t.tap(find.byKey(const ValueKey('rec-yes-r1')));
    await _settle(t);
    expect(find.text('এ মাসের খরচ আগেই রাখা হয়েছে'), findsOneWidget);
    expect(find.byKey(const ValueKey('rec-draft-r1')), findsNothing);
  });

  testWidgets('cross skips the month', (t) async {
    final repo = _repo();
    await pumpApp(t, const RecurringScreen(), overrides: _over(repo));
    await _settle(t);
    await t.tap(find.byKey(const ValueKey('rec-no-r1')));
    await _settle(t);
    expect(repo.skipped, hasLength(1));
    expect(repo.confirmed, isEmpty);
    expect(find.byKey(const ValueKey('rec-draft-r1')), findsNothing);
  });

  testWidgets('edit flow changes the day and saves', (t) async {
    final repo = _repo();
    await pumpApp(t, const RecurringScreen(), overrides: _over(repo));
    await _settle(t);
    await t.tap(find.byKey(const ValueKey('rec-r2')));
    await _settle(t);
    expect(find.text('নিয়মিত খরচ বদলান'), findsOneWidget);
    await t.tap(find.byKey(const ValueKey('rec-day-plus')));
    await t.pump();
    await t.ensureVisible(find.byKey(const ValueKey('rec-remind-7')));
    await t.pump();
    await t.tap(find.byKey(const ValueKey('rec-remind-7')));
    await t.pump();
    await t.tap(find.text('রাখুন'));
    await _settle(t);
    expect(repo.saved, hasLength(1));
    expect(repo.saved.single.$2, 'r2');
    expect(repo.saved.single.$1.dayOfMonth, 2);
    expect(repo.saved.single.$1.remindDaysBefore, 7);
    expect(repo.saved.single.$1.amountPaisa, 400000);
  });

  testWidgets('new bill needs a name', (t) async {
    final repo = _repo();
    await pumpApp(t, const RecurringScreen(), overrides: _over(repo));
    await _settle(t);
    await t.tap(find.text('নতুন নিয়মিত খরচ'));
    await _settle(t);
    await t.tap(find.text('রাখুন'));
    await t.pump();
    expect(find.text('নাম লিখুন'), findsOneWidget);
    expect(repo.saved, isEmpty);
  });

  testWidgets('a viewer sees the list but no buttons', (t) async {
    await pumpApp(
      t,
      const RecurringScreen(),
      overrides: _over(_repo(), role: FamilyRole.viewer),
    );
    await _settle(t);
    expect(find.text('নতুন নিয়মিত খরচ'), findsNothing);
    expect(find.byKey(const ValueKey('rec-yes-r1')), findsNothing);
    expect(find.text('বাসা ভাড়া'), findsOneWidget);
  });

  testWidgets('without push, local reminders are scheduled', (t) async {
    final gw = _Gateway();
    await pumpApp(
      t,
      const RecurringScreen(),
      overrides: _over(_repo(), gateway: gw),
    );
    await _settle(t);
    await t.pump(const Duration(milliseconds: 100));
    expect(gw.calls.where((c) => c.startsWith('schedule')), isNotEmpty);
  });

  test('next reminder is 09:00 Dhaka, remindDaysBefore days before', () {
    // Nov 5 04:00 UTC = 10:00 Dhaka; rent is due on the 5th, so the next reminder is Dec 3.
    final at = nextRecurringReminder(rent, DateTime.utc(2026, 11, 5, 4));
    expect(at, DateTime.utc(2026, 12, 3, 3));
    // Day 31 in a short month falls on the last day.
    const late = RecurringTemplate(
      id: 'x',
      name: 'x',
      amountPaisa: 1,
      dayOfMonth: 31,
      startsOn: '2026-01-01',
      remindDaysBefore: 0,
    );
    expect(
      nextRecurringReminder(late, DateTime.utc(2026, 2, 1)),
      DateTime.utc(2026, 2, 28, 3),
    );
  });
}
