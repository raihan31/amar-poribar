import 'package:amar_poribar/app/redirects.dart';
import 'package:amar_poribar/domain/models/role.dart';
import 'package:amar_poribar/features/shopping/state/shopping_providers.dart';
import 'package:amar_poribar/features/shopping/ui/bazaar_screen.dart';
import 'package:amar_poribar/features/transactions/ui/add_expense_screen.dart';
import 'package:amar_poribar/presentation/providers/auth_provider.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import '../../helpers/fake_voice_service.dart';
import '../../helpers/pump_app.dart';
import 'bazaar_fixtures.dart';

Future<void> _settle(WidgetTester t) async {
  await t.pump();
  await t.pump(const Duration(milliseconds: 50));
}

void main() {
  testWidgets('board: rows, totals, button amount', (t) async {
    final repo = FakeShoppingRepository(items: bazaarBoardItems());
    await pumpApp(t, const BazaarScreen(), overrides: bazaarOverrides(repo));
    await _settle(t);
    expect(find.text('বাজারের তালিকা'), findsOneWidget);
    expect(find.text('চাল · ৫ কেজি'), findsOneWidget);
    expect(find.text('আম্মু লিখেছেন · কেনা হয়েছে'), findsNWidgets(2));
    expect(find.text('আব্বু লিখেছেন · বাকি'), findsOneWidget);
    expect(find.text('দাদি লিখেছেন · বাকি'), findsOneWidget);
    expect(find.text('৳ ২,৮০০'), findsOneWidget);
    expect(find.text('কেনা হয়েছে (২টি)'), findsOneWidget);
    expect(find.text('বাকি আছে (২টি)'), findsOneWidget);
    expect(find.text('৳ ৬১০'), findsOneWidget);
    expect(find.text('আনুমানিক ৳ ২,৯৮০'), findsOneWidget);
    expect(find.text('বাজারে ৳ ৬১০ লিখুন'), findsOneWidget);
    // Rows are 64 dp tall at least and the tick box is 40 dp.
    final row = t.getSize(find.byKey(const ValueKey('shop-row-i3')));
    expect(row.height, greaterThanOrEqualTo(64));
    expect(
      t.getSize(find.byKey(const Key('shop-check-i3'))).height,
      greaterThanOrEqualTo(BazaarScreen.checkSize),
    );
  });

  testWidgets('ticking updates the totals and the button', (t) async {
    final repo = FakeShoppingRepository(items: bazaarBoardItems());
    await pumpApp(t, const BazaarScreen(), overrides: bazaarOverrides(repo));
    await _settle(t);
    await t.tap(find.byKey(const Key('shop-check-i4')));
    await _settle(t);
    expect(find.text('বাজারে ৳ ৭৯০ লিখুন'), findsOneWidget);
    expect(find.text('কেনা হয়েছে (৩টি)'), findsOneWidget);
    await t.tap(find.byKey(const Key('shop-check-i1')));
    await _settle(t);
    expect(find.text('বাজারে ৳ ৪৪০ লিখুন'), findsOneWidget);
  });

  testWidgets('typing "চাল দুই কেজি" adds name and quantity', (t) async {
    final repo = FakeShoppingRepository();
    await pumpApp(t, const BazaarScreen(), overrides: bazaarOverrides(repo));
    await _settle(t);
    expect(find.text('তালিকা খালি। নিচে লিখুন বা বলুন।'), findsOneWidget);
    await t.enterText(find.byKey(const Key('shop-input')), 'চাল দুই কেজি');
    await t.enterText(find.byKey(const Key('shop-price')), '120');
    await t.tap(find.byKey(const Key('shop-add')));
    await _settle(t);
    expect(find.text('চাল · দুই কেজি'), findsOneWidget);
    expect(find.text('৳ ১২০'), findsOneWidget);
  });

  testWidgets('the mic adds the spoken line', (t) async {
    final repo = FakeShoppingRepository();
    await pumpApp(
      t,
      const BazaarScreen(),
      overrides: [
        ...bazaarOverrides(repo),
        voiceServiceProvider
            .overrideWithValue(FakeVoiceService(listen: ['ডাল ২ কেজি'])),
      ],
    );
    await _settle(t);
    await t.tap(find.byKey(const Key('shop-mic')));
    await _settle(t);
    expect(find.text('ডাল · ২ কেজি'), findsOneWidget);
  });

  testWidgets('"বাজারে খরচ লিখুন" opens D4 prefilled', (t) async {
    final repo = FakeShoppingRepository(items: bazaarBoardItems());
    Object? extra;
    final router = GoRouter(
      initialLocation: Routes.bazaar,
      routes: [
        GoRoute(
          path: Routes.bazaar,
          builder: (_, __) => const BazaarScreen(),
        ),
        GoRoute(
          path: Routes.add,
          builder: (_, s) {
            extra = s.extra;
            return const Scaffold(body: Text('D4'));
          },
        ),
      ],
    );
    await pumpApp(
      t,
      const SizedBox(),
      router: router,
      overrides: bazaarOverrides(repo),
    );
    await _settle(t);
    await t.tap(find.byKey(const Key('shop-write-expense')));
    await _settle(t);
    await t.pump(const Duration(milliseconds: 400));
    expect(find.text('D4'), findsOneWidget);
    final p = extra! as AddExpensePrefill;
    expect(p.amountPaisa, 61000);
    expect(p.categoryKey, 'bazaar');
    expect(p.note, 'চাল, ডাল');
  });

  testWidgets('expense button is off with nothing bought and for a viewer',
      (t) async {
    final repo = FakeShoppingRepository(
      items: [
        bazaarItem('i3', 'ইলিশ', '২ কেজি', 280000, 'u-abbu'),
      ],
    );
    await pumpApp(t, const BazaarScreen(), overrides: bazaarOverrides(repo));
    await _settle(t);
    final ink = t.widget<InkWell>(find.byKey(const Key('shop-write-expense')));
    expect(ink.onTap, isNull);
  });

  testWidgets('a viewer cannot start an expense', (t) async {
    final repo = FakeShoppingRepository(items: bazaarBoardItems());
    await pumpApp(
      t,
      const BazaarScreen(),
      overrides: bazaarOverrides(repo, role: FamilyRole.viewer),
    );
    await _settle(t);
    final ink = t.widget<InkWell>(find.byKey(const Key('shop-write-expense')));
    expect(ink.onTap, isNull);
  });

  testWidgets('an event from another phone shows at once', (t) async {
    final repo = FakeShoppingRepository(items: bazaarBoardItems());
    await pumpApp(t, const BazaarScreen(), overrides: bazaarOverrides(repo));
    await _settle(t);
    repo.putRemote(
      bazaarItem('i9', 'লবণ', '১ কেজি', 4000, 'u-dadi', position: 9),
    );
    await _settle(t);
    expect(find.text('লবণ · ১ কেজি'), findsOneWidget);
    expect(find.text('বাকি আছে (৩টি)'), findsOneWidget);
  });

  testWidgets('"তালিকা শেষ" archives the list', (t) async {
    final repo = FakeShoppingRepository(items: bazaarBoardItems());
    await pumpApp(t, const BazaarScreen(), overrides: bazaarOverrides(repo));
    await _settle(t);
    await t.tap(find.byKey(const Key('shop-finish')));
    await _settle(t);
    expect(repo.finished, isTrue);
    expect(find.text('তালিকা খালি। নিচে লিখুন বা বলুন।'), findsOneWidget);
  });
}
