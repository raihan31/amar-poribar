import 'dart:async';

import 'package:amar_poribar/domain/models/role.dart';
import 'package:amar_poribar/features/categories/data/category_repository.dart';
import 'package:amar_poribar/features/categories/ui/categories_screen.dart';
import 'package:amar_poribar/features/entry/ui/category_picker_screen.dart';
import 'package:amar_poribar/features/family/state/family_providers.dart';
import 'package:amar_poribar/features/transactions/state/add_expense_controller.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import '../../goldens/golden_config.dart';
import '../../helpers/pump_app.dart';
import '../transactions/add_expense_fixtures.dart';

List<Override> _over(
  FakeCategoryRepository repo, {
  FamilyRole role = FamilyRole.owner,
}) =>
    [
      categoryRepositoryProvider.overrideWithValue(repo),
      addCategoriesProvider.overrideWith((ref) async => repo.rows),
      currentRoleProvider.overrideWithValue(role),
    ];

GoRouter _router() => GoRouter(
      routes: [
        GoRoute(path: '/', builder: (_, __) => const CategoriesScreen()),
        GoRoute(
          path: '/pick',
          builder: (_, __) => const CategoryPickerScreen(
            args: CategoryPickerArgs(amountPaisa: 50000),
          ),
        ),
      ],
    );

void main() {
  testWidgets('tabs switch between expense and income categories', (t) async {
    final repo = FakeCategoryRepository(kFixtureCategories);
    await pumpApp(t, const CategoriesScreen(), overrides: _over(repo));
    await t.pumpAndSettle();
    expect(find.text('খাত'), findsOneWidget);
    expect(find.text('✓ খরচ'), findsOneWidget);
    expect(find.text('আয়'), findsOneWidget);
    expect(find.text('বাজার ও মুদি'), findsOneWidget);
    expect(find.byKey(const Key('cat_c-salary')), findsNothing);
    expect(find.text('বেতন'), findsOneWidget); // only in the income card
    // The hidden one is shown with the word "লুকানো".
    expect(find.text('গ্যাস বিল'), findsOneWidget);
    expect(find.text('লুকানো'), findsOneWidget);
    expect(find.text('নতুন খাত'), findsOneWidget);

    await t.tap(find.byKey(const Key('cat_tab_income')));
    await t.pumpAndSettle();
    expect(find.text('✓ আয়'), findsOneWidget);
    expect(find.byKey(const Key('cat_c-salary')), findsOneWidget);
    expect(find.text('বাজার ও মুদি'), findsNothing);
  });

  testWidgets('hiding a category removes it from the A4 picker', (t) async {
    final repo = FakeCategoryRepository(kFixtureCategories);
    final router = _router();
    await pumpApp(t, const SizedBox(), router: router, overrides: _over(repo));
    await t.pumpAndSettle();

    unawaited(router.push('/pick'));
    await t.pumpAndSettle();
    expect(find.text('বাজার ও মুদি'), findsOneWidget);
    router.pop();
    await t.pumpAndSettle();

    await t.tap(find.byKey(const Key('cat_c-bazaar')));
    await t.pumpAndSettle();
    await t.tap(find.byKey(const Key('cat_hide_toggle')));
    await t.pump();
    await t.tap(find.byKey(const Key('cat_save')));
    await t.pumpAndSettle();
    expect(repo.calls.single, {
      'op': 'update',
      'id': 'c-bazaar',
      'isHidden': true,
    });
    expect(find.text('লুকানো'), findsNWidgets(2));

    unawaited(router.push('/pick'));
    await t.pumpAndSettle();
    expect(find.text('বাজার ও মুদি'), findsNothing);
    expect(find.text('বাসা ভাড়া'), findsOneWidget);
  });

  testWidgets('icon change and rename persist', (t) async {
    final repo = FakeCategoryRepository(kFixtureCategories);
    await pumpApp(t, const CategoriesScreen(), overrides: _over(repo));
    await t.pumpAndSettle();
    await t.tap(find.byKey(const Key('cat_c-rent')));
    await t.pumpAndSettle();
    await t.tap(find.byKey(const Key('cat_icon_key')));
    await t.enterText(find.byKey(const Key('cat_name_bn')), 'ভাড়া');
    await t.tap(find.byKey(const Key('cat_save')));
    await t.pumpAndSettle();
    expect(repo.calls.single, {
      'op': 'update',
      'id': 'c-rent',
      'nameBn': 'ভাড়া',
      'icon': 'key',
    });
    expect(repo.rows.firstWhere((c) => c.id == 'c-rent').icon, 'key');
    expect(find.text('ভাড়া'), findsOneWidget);
    expect(find.text('বাসা ভাড়া'), findsNothing);
  });

  testWidgets('new category is created in the current tab', (t) async {
    final repo = FakeCategoryRepository(kFixtureCategories);
    await pumpApp(t, const CategoriesScreen(), overrides: _over(repo));
    await t.pumpAndSettle();
    await t.tap(find.byKey(const Key('cat_tab_income')));
    await t.pumpAndSettle();
    await t.tap(find.byKey(const Key('cat_new')));
    await t.pumpAndSettle();
    // A name is required.
    await t.tap(find.byKey(const Key('cat_save')));
    await t.pump();
    expect(find.text('নাম লিখুন'), findsOneWidget);
    await t.enterText(find.byKey(const Key('cat_name_bn')), 'টিউশনি');
    await t.enterText(find.byKey(const Key('cat_name_en')), 'Tuition');
    await t.tap(find.byKey(const Key('cat_icon_school')));
    await t.tap(find.byKey(const Key('cat_save')));
    await t.pumpAndSettle();
    expect(repo.calls.single, {
      'op': 'create',
      'kind': 'income',
      'nameBn': 'টিউশনি',
      'nameEn': 'Tuition',
      'icon': 'school',
    });
    expect(find.text('টিউশনি'), findsOneWidget);
  });

  testWidgets('a member sees the grid but cannot edit', (t) async {
    final repo = FakeCategoryRepository(kFixtureCategories);
    await pumpApp(
      t,
      const CategoriesScreen(),
      overrides: _over(repo, role: FamilyRole.member),
    );
    await t.pumpAndSettle();
    expect(find.text('নতুন খাত'), findsNothing);
    await t.tap(find.byKey(const Key('cat_c-rent')));
    await t.pumpAndSettle();
    expect(find.byKey(const Key('cat_save')), findsNothing);
  });

  testWidgets('a failed save keeps the list and tells the person', (t) async {
    final repo = FakeCategoryRepository(kFixtureCategories)..failNext = true;
    await pumpApp(t, const CategoriesScreen(), overrides: _over(repo));
    await t.pumpAndSettle();
    await t.tap(find.byKey(const Key('cat_c-rent')));
    await t.pumpAndSettle();
    await t.tap(find.byKey(const Key('cat_hide_toggle')));
    await t.tap(find.byKey(const Key('cat_save')));
    await t.pumpAndSettle();
    expect(find.textContaining('খাত রাখা যায়নি'), findsOneWidget);
    // Only the fixture's hidden one.
    expect(find.text('লুকানো'), findsOneWidget);
  });

  goldenScreen(
    'E2_categories',
    const CategoriesScreen(),
    overrides: _over(FakeCategoryRepository(kFixtureCategories)),
  );
}
