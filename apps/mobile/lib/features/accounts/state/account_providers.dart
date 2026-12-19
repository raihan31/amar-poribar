import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../data/api/api_providers.dart';
import '../../../presentation/providers/providers.dart';
import '../../family/state/active_family.dart';
import '../../family/state/family_providers.dart';
import '../data/account_repository.dart';

/// Accounts of the active family. Tests override it with [FakeAccountRepository].
final accountRepositoryProvider = Provider<AccountRepository>((ref) {
  final family = ref.watch(activeFamilyProvider);
  if (family == null) return const EmptyAccountRepository();
  return ApiAccountRepository(
    ref.watch(localStoreProvider),
    ref.watch(ledgerApiProvider),
    family.id,
  );
});

final accountsProvider = StreamProvider<List<Account>>(
  (ref) => ref.watch(accountRepositoryProvider).watch(),
);

/// Only Owner and Admin change accounts (FR-ACC); members and viewers read them.
final canEditAccountsProvider = Provider<bool>(
  (ref) => ref.watch(currentRoleProvider).canEditAll,
);
