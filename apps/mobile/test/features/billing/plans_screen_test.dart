import 'dart:async';

import 'package:amar_poribar/data/database/database.dart';
import 'package:amar_poribar/data/database/local_store.dart';
import 'package:amar_poribar/domain/models/api/me.dart';
import 'package:amar_poribar/domain/models/role.dart';
import 'package:amar_poribar/features/billing/data/billing_repository.dart';
import 'package:amar_poribar/features/billing/state/billing_providers.dart';
import 'package:amar_poribar/features/billing/ui/plans_screen.dart';
import 'package:amar_poribar/features/family/state/active_family.dart';
import 'package:amar_poribar/features/family/state/family_providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/pump_app.dart';

CachedEntitlement _row({required int used, int quota = 100}) =>
    CachedEntitlement(
      familyId: 'f1',
      planCode: 'free',
      memberLimit: 3,
      aiQuotaMonth: quota,
      aiUsedMonth: used,
      flagsJson: '{}',
    );

const _family = FamilyInfo('f1', 'রহিম পরিবার', 'owner');

List<Override> _over(
  FakeBillingRepository repo, {
  FamilyRole role = FamilyRole.owner,
  List<Uri>? opened,
  bool launchOk = true,
}) =>
    [
      billingRepositoryProvider.overrideWithValue(repo),
      currentRoleProvider.overrideWithValue(role),
      activeFamilyProvider.overrideWithValue(_family),
      checkoutLauncherProvider.overrideWithValue((u) async {
        opened?.add(u);
        return launchOk;
      }),
      billingPollConfigProvider.overrideWithValue(
        const BillingPollConfig(
          interval: Duration(seconds: 1),
          timeout: Duration(seconds: 5),
        ),
      ),
    ];

Future<void> _settle(WidgetTester t) async {
  await t.pump();
  await t.pump(const Duration(milliseconds: 50));
  await t.pump(const Duration(milliseconds: 50));
}

void main() {
  testWidgets('three plan cards with the exact strings', (t) async {
    await pumpApp(
      t,
      const PlansScreen(),
      overrides: _over(FakeBillingRepository()),
    );
    await _settle(t);
    expect(find.text('প্ল্যান'), findsOneWidget);
    expect(find.text('ফ্রি'), findsOneWidget);
    expect(find.text('পরিবার প্লাস'), findsOneWidget);
    expect(find.text('প্রবাসী'), findsOneWidget);
    expect(find.text('✓ এখন আছে'), findsOneWidget);
    expect(find.text('১টি পরিবার, ৩ জন সদস্য'), findsOneWidget);
    expect(find.text('মাসে ১০০টি এআই লেখা'), findsOneWidget);
    expect(find.text('৬ মাসের হিসাব'), findsOneWidget);
    expect(find.text('৮ জন সদস্য, সব পুরনো হিসাব'), findsOneWidget);
    expect(find.textContaining('৳ ৯৯ / মাস'), findsOneWidget);
    expect(find.textContaining('৳ ১৪৯ / মাস'), findsOneWidget);
    expect(find.text('প্লাসের সব কিছু'), findsOneWidget);
    expect(find.text('আমরা আপনার বিকাশের পিন চাই না।'), findsOneWidget);
    expect(find.text('বিকাশ দিয়ে দিন'), findsOneWidget);
    expect(find.text('নগদ দিয়ে দিন'), findsOneWidget);
    expect(find.text('কার্ড দিয়ে দিন'), findsOneWidget);
  });

  testWidgets('bKash opens the checkout URL through the launcher', (t) async {
    final repo = FakeBillingRepository();
    final opened = <Uri>[];
    await pumpApp(
      t,
      const PlansScreen(),
      overrides: _over(repo, opened: opened),
    );
    await _settle(t);
    await t.tap(find.byKey(const Key('plan_pay_bkash')));
    await _settle(t);
    expect(repo.checkouts.single.planCode, 'plus');
    expect(repo.checkouts.single.interval, 'month');
    expect(repo.checkouts.single.provider, 'bkash');
    expect(opened.single.toString(), 'https://pay.example/bkash/pay1');
  });

  testWidgets('yearly and the probashi plan are sent as chosen', (t) async {
    final repo = FakeBillingRepository();
    await pumpApp(t, const PlansScreen(), overrides: _over(repo));
    await _settle(t);
    await t.tap(find.byKey(const Key('plan_interval_year')));
    await t.pump();
    await t.tap(find.byKey(const Key('plan_pay_nagad')));
    await _settle(t);
    expect(repo.checkouts.last.interval, 'year');
    expect(repo.checkouts.last.provider, 'nagad');
    await t.tap(find.byKey(const Key('plan_card_probashi')));
    await t.pump();
    await t.tap(find.byKey(const Key('plan_pay_card')));
    await _settle(t);
    expect(repo.checkouts.last.planCode, 'probashi');
    expect(repo.checkouts.last.interval, 'month');
    expect(repo.checkouts.last.provider, 'card');
  });

  testWidgets('a launcher that cannot open shows a message', (t) async {
    await pumpApp(
      t,
      const PlansScreen(),
      overrides: _over(FakeBillingRepository(), launchOk: false),
    );
    await _settle(t);
    await t.tap(find.byKey(const Key('plan_pay_bkash')));
    await _settle(t);
    expect(
      find.text('পেমেন্টের পাতা খোলা যায়নি। আবার চেষ্টা করুন।'),
      findsOneWidget,
    );
  });

  testWidgets('return link polls until active (AC-39 client)', (t) async {
    final repo = FakeBillingRepository();
    await repo.checkout(planCode: 'plus', interval: 'month', provider: 'bkash');
    await pumpApp(
      t,
      const PlansScreen(returnPaymentId: 'pay1', returnStatus: 'success'),
      overrides: _over(repo),
    );
    await _settle(t);
    expect(find.text('পেমেন্টের খবরের অপেক্ষায়…'), findsOneWidget);
    await t.pump(const Duration(seconds: 2));
    expect(find.text('প্ল্যান চালু হয়েছে'), findsNothing);
    await repo.completePayment();
    await t.pump(const Duration(seconds: 1));
    await _settle(t);
    expect(find.text('প্ল্যান চালু হয়েছে'), findsOneWidget);
  });

  testWidgets('polling gives up after the timeout', (t) async {
    await pumpApp(
      t,
      const PlansScreen(returnPaymentId: 'pay1', returnStatus: 'success'),
      overrides: _over(FakeBillingRepository()),
    );
    await _settle(t);
    for (var i = 0; i < 8; i++) {
      await t.pump(const Duration(seconds: 1));
    }
    expect(find.text('এখনো খবর আসেনি। একটু পরে আবার দেখুন।'), findsOneWidget);
  });

  testWidgets('a failed return shows the failure at once', (t) async {
    await pumpApp(
      t,
      const PlansScreen(returnPaymentId: 'pay1', returnStatus: 'failed'),
      overrides: _over(FakeBillingRepository()),
    );
    await _settle(t);
    expect(find.text('পেমেন্ট হয়নি। আবার চেষ্টা করুন।'), findsOneWidget);
  });

  testWidgets('a non-owner cannot buy and can tell the owner', (t) async {
    await pumpApp(
      t,
      const PlansScreen(),
      overrides: _over(FakeBillingRepository(), role: FamilyRole.member),
    );
    await _settle(t);
    expect(find.text('বিকাশ দিয়ে দিন'), findsNothing);
    expect(find.text('নগদ দিয়ে দিন'), findsNothing);
    expect(find.text('মালিককে জানান'), findsOneWidget);
    expect(find.byKey(const Key('plan_tell_owner')), findsOneWidget);
  });

  testWidgets('quota card shows only when the AI quota is used up', (t) async {
    final rows = StreamController<CachedEntitlement?>();
    addTearDown(rows.close);
    await pumpApp(
      t,
      const PlansScreen(),
      overrides: [
        ..._over(FakeBillingRepository()),
        entitlementsProvider.overrideWith((ref) => rows.stream),
      ],
    );
    await _settle(t);
    expect(find.byKey(const Key('quota_card')), findsNothing);

    rows.add(_row(used: 99));
    await _settle(t);
    expect(find.byKey(const Key('quota_card')), findsNothing);

    rows.add(_row(used: 100));
    await _settle(t);
    expect(
      find.text('এ মাসের এআই শেষ। হাতে লিখে বা অফলাইন কথায় চলবে।'),
      findsOneWidget,
    );

    rows.add(_row(used: 0, quota: 1000));
    await _settle(t);
    expect(find.byKey(const Key('quota_card')), findsNothing);
  });

  test('fake gateway flow upgrades the entitlements row', () async {
    final store = await LocalStore.open(AppDatabase.memory());
    addTearDown(() => store.db.close());
    final repo = FakeBillingRepository(store: store);
    await repo.checkout(planCode: 'plus', interval: 'month', provider: 'bkash');
    expect(await store.entitlements('f1'), isNull);
    await repo.completePayment();
    final row = await store.entitlements('f1');
    expect(row!.planCode, 'plus');
    expect(row.aiQuotaMonth, 1000);
    expect(row.memberLimit, 8);
    expect((await repo.subscription()).active, isTrue);
  });
}
