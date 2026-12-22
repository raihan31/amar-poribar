import 'package:amar_poribar/data/api/family_api.dart';
import 'package:amar_poribar/data/database/database.dart';
import 'package:amar_poribar/data/database/local_store.dart';
import 'package:amar_poribar/domain/models/api/me.dart';
import 'package:amar_poribar/features/family/data/family_list_repository.dart';
import 'package:amar_poribar/features/family/state/active_family.dart';
import 'package:amar_poribar/features/family/state/budgets_provider.dart';
import 'package:amar_poribar/features/family/state/family_providers.dart';
import 'package:amar_poribar/features/family/ui/family_switch_screen.dart';
import 'package:amar_poribar/presentation/providers/auth_provider.dart';
import 'package:amar_poribar/presentation/providers/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import '../../app/router_test.dart' show FakeAuth;
import '../../helpers/pump_app.dart';

const f1 = FamilyInfo('f1', 'রহিম পরিবার', 'owner');
const f2 = FamilyInfo('f2', 'দাদা-দাদির বাড়ি', 'member');

GoRouter _router() => GoRouter(
      initialLocation: '/families',
      routes: [
        GoRoute(
          path: '/families',
          builder: (_, __) => const FamilySwitchScreen(),
        ),
        GoRoute(path: '/home', builder: (_, __) => const Text('HOME')),
        GoRoute(path: '/consent', builder: (_, s) => Text('CONSENT ${s.uri}')),
        GoRoute(
          path: '/join/:token',
          builder: (_, s) => Text('JOIN ${s.pathParameters['token']}'),
        ),
      ],
    );

List<Override> overrides({String? stored}) {
  final fake = FakeAuth()
    ..set(const AuthState(loaded: true, token: 't', families: [f1, f2]));
  return [
    authProvider.overrideWith((ref) => fake),
    familyCountsProvider.overrideWith(
      (ref) async => {
        'f1': const FamilyCounts(members: 5),
        'f2': const FamilyCounts(members: 4, unreadChat: 3, alerts: 1),
      },
    ),
  ];
}

Future<void> _pump(WidgetTester t) async {
  await pumpApp(t, const SizedBox(), router: _router(), overrides: overrides());
  for (var i = 0; i < 5; i++) {
    await t.pump(const Duration(milliseconds: 50));
  }
}

void main() {
  testWidgets('cards show role, members, unread and alert words', (t) async {
    await _pump(t);
    expect(find.text('কোন পরিবার?'), findsOneWidget);
    expect(find.text('আপনি দুটি পরিবারে আছেন। ছবিতে চাপ দিন।'), findsOneWidget);
    expect(find.text('রহিম পরিবার'), findsOneWidget);
    expect(find.text('মালিক'), findsOneWidget);
    expect(find.text('সদস্য'), findsOneWidget);
    expect(find.text('৫ জন'), findsOneWidget);
    expect(find.text('৪ জন'), findsOneWidget);
    expect(find.text('✓ এখন এটি খোলা আছে'), findsOneWidget);
    expect(find.text('৩টি নতুন'), findsOneWidget);
    expect(find.text('১টি সতর্কতা'), findsOneWidget);
  });

  testWidgets('selecting a family switches, says so and opens home', (t) async {
    await _pump(t);
    final c = appContainer(t);
    expect(c.read(activeFamilyProvider)?.id, 'f1');
    await t.tap(find.byKey(const Key('fam_card_f2')));
    await t.pump();
    await t.pump(const Duration(milliseconds: 100));
    expect(c.read(activeFamilyProvider)?.id, 'f2');
    expect(find.text('HOME'), findsOneWidget);
    expect(find.text('বদলানো হয়েছে'), findsOneWidget);
  });

  test('switching clears family-scoped providers', () async {
    final store = await LocalStore.open(AppDatabase.memory());
    addTearDown(store.db.close);
    await store.replaceBudgets('f1', [_b('b1', 'warning')]);
    await store.replaceBudgets('f2', [_b('b2', 'ok'), _b('b3', 'ok')]);
    final fake = FakeAuth()
      ..set(const AuthState(loaded: true, token: 't', families: [f1, f2]));
    final c = ProviderContainer(
      overrides: [
        localStoreProvider.overrideWithValue(store),
        authProvider.overrideWith((ref) => fake),
      ],
    );
    addTearDown(c.dispose);
    await c.read(activeFamilyIdProvider.notifier).loaded;
    final sub = c.listen(budgetsProvider, (_, __) {});
    addTearDown(sub.close);
    Future<void> settle() =>
        Future<void>.delayed(const Duration(milliseconds: 50));
    await settle();
    expect(sub.read().valueOrNull?.map((b) => b.id), ['b1']);
    await c.read(activeFamilyIdProvider.notifier).select('f2');
    await settle();
    expect(sub.read().valueOrNull?.map((b) => b.id).toSet(), {'b2', 'b3'});
  });

  testWidgets('new family opens consent in create mode', (t) async {
    await _pump(t);
    await t.tap(find.byKey(const Key('fam_switch_new')));
    await t.pumpAndSettle();
    expect(find.text('CONSENT /consent?mode=create'), findsOneWidget);
  });

  testWidgets('pasting an invite link goes to /join/:token', (t) async {
    await _pump(t);
    await t.ensureVisible(find.byKey(const Key('fam_switch_join')));
    await t.tap(find.byKey(const Key('fam_switch_join')));
    await t.pump();
    await t.enterText(
      find.byKey(const Key('fam_switch_link')),
      'https://amarporibar.app/join/abc123XY',
    );
    await t.ensureVisible(find.byKey(const Key('fam_switch_go')));
    await t.tap(find.byKey(const Key('fam_switch_go')));
    await t.pumpAndSettle();
    expect(find.text('JOIN abc123XY'), findsOneWidget);
  });

  testWidgets('a bad link shows the error', (t) async {
    await _pump(t);
    await t.ensureVisible(find.byKey(const Key('fam_switch_join')));
    await t.tap(find.byKey(const Key('fam_switch_join')));
    await t.pump();
    await t.enterText(find.byKey(const Key('fam_switch_link')), '??');
    await t.ensureVisible(find.byKey(const Key('fam_switch_go')));
    await t.tap(find.byKey(const Key('fam_switch_go')));
    await t.pump();
    expect(find.text('এই লিংক ঠিক নয়। আবার দেখুন।'), findsOneWidget);
  });

  test('inviteTokenFrom reads links and bare tokens', () {
    expect(inviteTokenFrom('amarporibar://join/tok_en-1'), 'tok_en-1');
    expect(inviteTokenFrom(' abcdef12 '), 'abcdef12');
    expect(inviteTokenFrom(''), isNull);
    expect(inviteTokenFrom('a b'), isNull);
  });

  test('counts come from the local cache; alerts are non-ok budgets', () async {
    final store = await LocalStore.open(AppDatabase.memory());
    addTearDown(store.db.close);
    await store.replaceBudgets('f2', [
      _b('x', 'warning'),
      _b('y', 'exceeded'),
      _b('z', 'ok'),
    ]);
    await store.replaceMembers('f2', [
      {'userId': 'u1', 'role': 'owner'},
      {'userId': 'u2', 'role': 'member'},
    ]);
    final repo = FamilyListRepository(_NoApi(), store: store);
    final m = await repo.counts(
      [f1, f2],
      month: currentBudgetMonth(),
      activeId: 'f1',
      activeUnread: 7,
    );
    expect(m['f2']!.alerts, 2);
    expect(m['f2']!.members, 2);
    expect(m['f2']!.unreadChat, 0);
    expect(m['f1']!.unreadChat, 7);
  });
}

Map<String, dynamic> _b(String id, String level) => {
      'id': id,
      'month': currentBudgetMonth(),
      'limitPaisa': 1000,
      'spentPaisa': 0,
      'level': level,
    };

class _NoApi implements FamilyApi {
  @override
  dynamic noSuchMethod(Invocation i) => throw UnimplementedError();
}
