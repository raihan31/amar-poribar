import 'package:amar_poribar/domain/models/api/draft.dart';
import 'package:amar_poribar/features/entry/data/entry_repository.dart';
import 'package:amar_poribar/features/entry/data/fake_entry_repository.dart';
import 'package:amar_poribar/features/entry/data/merchant_rule_repository.dart';
import 'package:amar_poribar/features/entry/domain/rule_candidate.dart';
import 'package:amar_poribar/features/entry/state/entry_controller.dart';
import 'package:amar_poribar/features/entry/ui/learned_rules_screen.dart';
import 'package:amar_poribar/features/entry/ui/voice_entry_screen.dart';
import 'package:amar_poribar/features/home/state/home_providers.dart';
import 'package:amar_poribar/features/transactions/data/fake_transaction_repository.dart';
import 'package:amar_poribar/presentation/providers/auth_provider.dart';
import 'package:amar_poribar/presentation/providers/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../goldens/golden_config.dart';
import '../../helpers/fake_voice_service.dart';
import '../../helpers/pump_app.dart';
import '../transactions/add_expense_fixtures.dart';

TransactionDraft _draft({
  String? categoryKey = 'other_expense',
  String? counterparty = 'shopno',
  String note = '',
}) =>
    TransactionDraft(
      type: 'expense',
      amountPaisa: 50000,
      feePaisa: 0,
      occurredAt: '2026-11-09T04:00:00.000Z',
      categoryKey: categoryKey,
      accountType: 'cash',
      note: note,
      counterparty: counterparty,
      trxId: null,
      source: 'ai_text',
      confidence: 0.9,
    );

List<Override> _over(
  FakeMerchantRuleRepository rules, {
  List<TransactionDraft> drafts = const [],
}) =>
    [
      ...addExpenseOverrides(FakeTransactionRepository()),
      merchantRuleRepositoryProvider.overrideWithValue(rules),
      entryRepositoryProvider.overrideWithValue(
        FakeEntryRepository(remote: (_) async => drafts),
      ),
      entryAfterSaveProvider.overrideWithValue(() async {}),
      voiceServiceProvider.overrideWithValue(FakeVoiceService()),
      categoryNamesProvider.overrideWith(
        (ref) async => {for (final c in kFixtureCategories) c.id: c.nameBn},
      ),
    ];

// A sentence the offline parser cannot read, so the (fake) AI answers.
const _text = 'শপনো থেকে কিছু কিনলাম';

Future<void> _saveWithCategory(
  WidgetTester t,
  FakeMerchantRuleRepository rules,
  List<TransactionDraft> drafts, {
  String? pick,
}) async {
  await pumpApp(
    t,
    const VoiceEntryScreen(initialText: _text),
    overrides: _over(rules, drafts: drafts),
  );
  await t.pumpAndSettle();
  await appContainer(t).read(localStoreProvider).replaceCategories([
    for (final c in kFixtureCategories) c.toJson(),
  ]);
  final c = appContainer(t).read(entryControllerProvider.notifier);
  if (pick != null) await c.setCategory(0, pick);
  await t.tap(find.byKey(const Key('entry_yes')));
  await t.pumpAndSettle();
}

void main() {
  test('merchant is the counterparty or a first word of 3+ letters', () {
    expect(merchantOf(_draft(counterparty: 'Shopno')), 'Shopno');
    expect(merchantOf(_draft(counterparty: null, note: 'ডেসকো বিল')), 'ডেসকো');
    expect(merchantOf(_draft(counterparty: null, note: 'আজ বাজার')), isNull);
    expect(merchantOf(_draft(counterparty: ' ab ', note: '')), isNull);
    expect(normalisePattern(' Shopno '), 'shopno');
  });

  testWidgets('prompt appears only when the category was changed', (t) async {
    final rules = FakeMerchantRuleRepository();
    await _saveWithCategory(t, rules, [_draft()]);
    expect(find.byKey(const Key('rule_card')), findsNothing);
  });

  testWidgets('changed category asks; yes posts once with lowercase pattern',
      (t) async {
    final rules = FakeMerchantRuleRepository();
    await _saveWithCategory(
      t,
      rules,
      [_draft(counterparty: 'Shopno')],
      pick: 'bazaar',
    );
    expect(find.byKey(const Key('rule_card')), findsOneWidget);
    expect(
      find.text('এরপর থেকে "Shopno" সবসময় বাজার ও মুদিয় রাখব?'),
      findsOneWidget,
    );
    await t.tap(find.byKey(const Key('rule_yes')));
    await t.pumpAndSettle();
    expect(rules.posts, [
      {'pattern': 'shopno', 'categoryId': 'c-bazaar'},
    ]);
    expect(find.byKey(const Key('rule_card')), findsNothing);
  });

  testWidgets('no never asks again for the same pair in this session',
      (t) async {
    final rules = FakeMerchantRuleRepository();
    await _saveWithCategory(
      t,
      rules,
      [_draft(counterparty: 'Shopno')],
      pick: 'bazaar',
    );
    await t.tap(find.byKey(const Key('rule_no')));
    await t.pumpAndSettle();
    expect(rules.posts, isEmpty);
    // Same merchant and category again: no question.
    final c = appContainer(t).read(entryControllerProvider.notifier);
    await c.submit(_text, source: EntrySource.text);
    await c.setCategory(0, 'bazaar');
    expect(await c.save(0), isTrue);
    expect(c.takeRuleOffer(), isNull);
  });

  testWidgets('offline yes is queued and sent later', (t) async {
    final rules = FakeMerchantRuleRepository()..offline = true;
    await _saveWithCategory(
      t,
      rules,
      [_draft(counterparty: 'Shopno')],
      pick: 'bazaar',
    );
    await t.tap(find.byKey(const Key('rule_yes')));
    await t.pumpAndSettle();
    expect(rules.queued, hasLength(1));
    expect(rules.posts, isEmpty);
    rules.offline = false;
    expect(await rules.list(), hasLength(1));
    expect(rules.posts, hasLength(1));
  });

  testWidgets('list shows rules and delete removes one', (t) async {
    final rules = FakeMerchantRuleRepository(const [
      MerchantRule(id: 'r1', pattern: 'স্বপ্ন', categoryId: 'c-bazaar'),
      MerchantRule(id: 'r2', pattern: 'ডেসকো', categoryId: 'c-rent'),
    ]);
    await pumpApp(t, const LearnedRulesScreen(), overrides: _over(rules));
    await t.pumpAndSettle();
    expect(find.byKey(const Key('rule_r1')), findsOneWidget);
    expect(find.byKey(const Key('rule_r2')), findsOneWidget);
    await t.tap(find.byKey(const Key('rule_delete_r1')));
    await t.pumpAndSettle();
    expect(find.byKey(const Key('rule_r1')), findsNothing);
    expect(find.byKey(const Key('rule_r2')), findsOneWidget);
    expect(rules.rules.map((r) => r.id), ['r2']);
  });

  goldenScreen(
    'D7_rule_learn',
    const LearnedRulesScreen(
      offer: RuleOffer(
        pattern: 'শপনো',
        merchant: 'শপনো',
        categoryKey: 'bazaar',
        fromKey: 'other_expense',
      ),
    ),
    overrides: _over(
      FakeMerchantRuleRepository(const [
        MerchantRule(id: 'r1', pattern: 'স্বপ্ন', categoryId: 'c-bazaar'),
        MerchantRule(id: 'r2', pattern: 'ডেসকো', categoryId: 'c-rent'),
      ]),
    ),
  );
}
