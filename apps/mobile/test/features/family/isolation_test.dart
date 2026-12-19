import 'package:amar_poribar/data/database/database.dart';
import 'package:amar_poribar/data/database/local_store.dart';
import 'package:amar_poribar/domain/models/api/me.dart';
import 'package:amar_poribar/features/family/state/active_family.dart';
import 'package:amar_poribar/features/family/state/budgets_provider.dart';
import 'package:amar_poribar/presentation/providers/auth_provider.dart';
import 'package:amar_poribar/presentation/providers/providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../app/router_test.dart' show FakeAuth;

const a = FamilyInfo('fa', 'রহিম পরিবার', 'owner');
const b = FamilyInfo('fb', 'দাদা-দাদির বাড়ি', 'member');

Map<String, dynamic> _row(String id, String level) => {
      'id': id,
      'month': currentBudgetMonth(),
      'limitPaisa': 5000,
      'spentPaisa': 0,
      'level': level,
    };

/// Two families on one device never mix data (FR-FAM-04).
void main() {
  test('budgets of one family are never shown in the other', () async {
    final store = await LocalStore.open(AppDatabase.memory());
    addTearDown(store.db.close);
    await store.replaceBudgets('fa', [_row('a1', 'ok')]);
    await store.replaceBudgets('fb', [_row('b1', 'warning'), _row('b2', 'ok')]);

    final fake = FakeAuth()
      ..set(const AuthState(loaded: true, token: 't', families: [a, b]));
    final c = ProviderContainer(
      overrides: [
        localStoreProvider.overrideWithValue(store),
        authProvider.overrideWith((ref) => fake),
      ],
    );
    addTearDown(c.dispose);
    await c.read(activeFamilyIdProvider.notifier).loaded;

    final seen = <Set<String>>[];
    final sub = c.listen<AsyncValue<List<CachedBudget>>>(
      budgetsProvider,
      (_, next) {
        final v = next.valueOrNull;
        if (v != null) seen.add({for (final x in v) x.id});
      },
      fireImmediately: true,
    );
    addTearDown(sub.close);

    Future<void> settle() =>
        Future<void>.delayed(const Duration(milliseconds: 50));
    await settle();
    expect(sub.read().valueOrNull!.map((x) => x.id), ['a1']);

    await c.read(activeFamilyIdProvider.notifier).select('fb');
    await settle();
    expect(sub.read().valueOrNull!.map((x) => x.id).toSet(), {'b1', 'b2'});

    await c.read(activeFamilyIdProvider.notifier).select('fa');
    await settle();
    expect(sub.read().valueOrNull!.map((x) => x.id), ['a1']);

    // No snapshot ever held rows of both families at once.
    for (final s in seen) {
      expect(
        s.any((i) => i.startsWith('a')) && s.any((i) => i.startsWith('b')),
        isFalse,
      );
    }
  });
}
