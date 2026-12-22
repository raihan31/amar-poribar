import 'package:amar_poribar/data/api/api_transport.dart';
import 'package:amar_poribar/data/api/ledger_api.dart';
import 'package:amar_poribar/data/database/database.dart';
import 'package:amar_poribar/data/database/local_store.dart';
import 'package:amar_poribar/domain/models/member.dart';
import 'package:amar_poribar/domain/models/role.dart';
import 'package:amar_poribar/features/accounts/data/account_repository.dart';
import 'package:amar_poribar/features/accounts/state/account_providers.dart';
import 'package:amar_poribar/features/accounts/ui/accounts_screen.dart';
import 'package:amar_poribar/features/family/state/family_providers.dart';
import 'package:amar_poribar/features/home/state/home_providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import '../../helpers/pump_app.dart';

const _members = [
  Member(userId: 'u-abbu', name: 'আব্বু', role: FamilyRole.owner),
  Member(userId: 'u-ammu', name: 'আম্মু', role: FamilyRole.admin),
];

List<Override> _over(
  FakeAccountRepository repo, {
  FamilyRole role = FamilyRole.owner,
  bool offline = false,
}) =>
    [
      accountRepositoryProvider.overrideWithValue(repo),
      currentRoleProvider.overrideWithValue(role),
      membersProvider.overrideWith((ref) => Stream.value(_members)),
      homeOfflineProvider.overrideWithValue(offline),
    ];

Future<void> _settle(WidgetTester t) async {
  await t.pump();
  await t.pump(const Duration(milliseconds: 50));
  await t.pump(const Duration(milliseconds: 400)); // sheets slide in/out
}

Future<void> _tapVisible(WidgetTester t, Finder f) async {
  await t.ensureVisible(f);
  await t.pump();
  await t.tap(f);
  await t.pump();
}

void main() {
  repoTests();
  testWidgets('rows show type word, owner chip and balance; total adds up', (
    t,
  ) async {
    await pumpApp(
      t,
      const AccountsScreen(),
      overrides: _over(FakeAccountRepository()),
    );
    await _settle(t);
    expect(find.text('ক্যাশ'), findsWidgets);
    expect(find.text('আম্মুর বিকাশ'), findsOneWidget);
    expect(find.text('আম্মুর'), findsOneWidget);
    expect(find.text('আব্বুর'), findsNWidgets(2));
    expect(find.text('সবার'), findsNWidgets(2));
    expect(find.text('৳ ৮,৪৫০'), findsOneWidget);
    expect(find.text('৳ ১,২৪,৮৫০'), findsOneWidget);
    expect(find.text('শেষ হিসাব অনুযায়ী'), findsNothing);
  });

  testWidgets('negative balance shows − in the danger colour', (t) async {
    final repo = FakeAccountRepository(
      accounts: const [
        Account(id: 'x', name: 'কার্ড', type: 'card', balancePaisa: -250000),
      ],
    );
    await pumpApp(t, const AccountsScreen(), overrides: _over(repo));
    await _settle(t);
    final w = t.widget<Text>(find.byKey(const ValueKey('acct-balance-x')));
    expect(w.data, '−৳ ২,৫০০');
    expect(w.style!.color, const Color(0xFFB3261E));
  });

  testWidgets('members and viewers see read-only rows, no add button', (
    t,
  ) async {
    for (final role in [FamilyRole.member, FamilyRole.viewer]) {
      await pumpApp(
        t,
        const AccountsScreen(),
        overrides: _over(FakeAccountRepository(), role: role),
      );
      await _settle(t);
      expect(find.text('অ্যাকাউন্ট যোগ করুন'), findsNothing);
      await t.tap(find.byKey(const ValueKey('acct-a-cash')));
      await _settle(t);
      expect(find.text('অ্যাকাউন্ট বদলান'), findsNothing);
    }
  });

  testWidgets('offline adds local unsynced entries and shows the caption', (
    t,
  ) async {
    final repo = FakeAccountRepository(
      accounts: const [
        Account(
          id: 'c',
          name: 'ক্যাশ',
          type: 'cash',
          balancePaisa: 845000,
          unsyncedPaisa: -45000,
        ),
      ],
    );
    await pumpApp(
      t,
      const AccountsScreen(),
      overrides: _over(repo, offline: true),
    );
    await _settle(t);
    expect(find.text('৳ ৮,০০০'), findsNWidgets(2)); // row + total
    expect(find.text('শেষ হিসাব অনুযায়ী'), findsOneWidget);
  });

  testWidgets('online ignores unsynced entries', (t) async {
    final repo = FakeAccountRepository(
      accounts: const [
        Account(
          id: 'c',
          name: 'ক্যাশ',
          type: 'cash',
          balancePaisa: 845000,
          unsyncedPaisa: -45000,
        ),
      ],
    );
    await pumpApp(t, const AccountsScreen(), overrides: _over(repo));
    await _settle(t);
    expect(find.text('৳ ৮,৪৫০'), findsNWidgets(2));
  });

  testWidgets('create flow calls the repository with type bkash', (t) async {
    final repo = FakeAccountRepository();
    await pumpApp(t, const AccountsScreen(), overrides: _over(repo));
    await _settle(t);
    await t.tap(find.text('অ্যাকাউন্ট যোগ করুন'));
    await _settle(t);
    await t.tap(find.byKey(const ValueKey('acct-type-bkash')));
    await t.pump();
    await t.enterText(find.byKey(const ValueKey('acct-name')), 'নানির বিকাশ');
    await _tapVisible(t, find.byKey(const ValueKey('acct-owner-u-ammu')));
    await t.pump();
    await _tapVisible(t, find.text('৫').last);
    await _tapVisible(t, find.text('০').last);
    await _tapVisible(t, find.text('অ্যাকাউন্ট যোগ করুন').last);
    await _settle(t);
    expect(repo.created, hasLength(1));
    expect(repo.created.single['type'], 'bkash');
    expect(repo.created.single['name'], 'নানির বিকাশ');
    expect(repo.created.single['ownerUserId'], 'u-ammu');
    expect(repo.created.single['openingBalancePaisa'], 5000);
    expect(find.text('নানির বিকাশ'), findsOneWidget);
  });

  testWidgets('archive asks first, then archives instead of deleting', (
    t,
  ) async {
    final repo = FakeAccountRepository();
    await pumpApp(t, const AccountsScreen(), overrides: _over(repo));
    await _settle(t);
    await t.tap(find.byKey(const ValueKey('acct-a-card')));
    await _settle(t);
    await _tapVisible(t, find.text('বন্ধ করুন'));
    await _settle(t);
    expect(find.text('এই অ্যাকাউন্ট বন্ধ করবেন?'), findsOneWidget);
    expect(repo.archivedIds, isEmpty);
    await t.tap(find.text('না, থাকুক'));
    await _settle(t);
    expect(repo.archivedIds, isEmpty);
    await _tapVisible(t, find.text('বন্ধ করুন'));
    await _settle(t);
    await t.tap(find.text('হ্যাঁ, বন্ধ করুন'));
    await _settle(t);
    expect(repo.archivedIds, ['a-card']);
    expect(find.byKey(const ValueKey('acct-a-card')), findsNothing);
  });

  group('possessive', () {
    test('possessive endings', () {
      expect(possessive('আম্মু'), 'আম্মুর');
      expect(possessive('রহিম'), 'রহিমের');
    });
  });
}

void repoTests() {
  test('ApiAccountRepository adds only unpushed local entries', () async {
    final store = await LocalStore.open(AppDatabase.memory());
    addTearDown(() => store.db.close());
    await store.replaceAccounts([
      {'id': 'c', 'name': 'ক্যাশ', 'type': 'cash', 'balancePaisa': 100000},
      {
        'id': 'old',
        'name': 'পুরনো',
        'type': 'bank',
        'balancePaisa': 5,
        'archived': true,
      },
    ]);
    await store.addTransaction(
      type: 'expense',
      amountPaisa: 30000,
      accountId: 'c',
      familyId: 'f1',
    );
    await store.setMeta('server_pushed_seq', '${await store.currentSeq()}');
    await store.addTransaction(
      type: 'expense',
      amountPaisa: 10000,
      accountId: 'c',
      familyId: 'f1',
    );
    await store.addTransaction(
      type: 'income',
      amountPaisa: 2500,
      accountId: 'c',
      familyId: 'f1',
    );
    final repo = ApiAccountRepository(
      store,
      LedgerApi(ApiTransport(http.Client(), 'http://x')),
      'f1',
    );
    final list = await repo.watch().first;
    expect(list.map((a) => a.id), ['c']); // archived hidden
    expect(list.single.balancePaisa, 100000);
    expect(list.single.unsyncedPaisa, -7500);
    expect(list.single.shown(offline: true), 92500);
    expect(list.single.shown(offline: false), 100000);
  });
}
