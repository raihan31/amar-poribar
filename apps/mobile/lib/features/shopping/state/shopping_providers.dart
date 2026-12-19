import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../data/realtime/realtime_providers.dart';
import '../../../presentation/providers/auth_provider.dart';
import '../../../presentation/providers/providers.dart';
import '../../family/state/active_family.dart';
import '../../family/state/family_providers.dart';
import '../data/shopping_repository.dart';

export '../data/shopping_repository.dart';

/// The bazaar list of the active family (T-MOB-63). Registers for catch-up after each socket
/// reconnect. Tests override it with [FakeShoppingRepository].
final shoppingRepositoryProvider = Provider<ShoppingRepository>((ref) {
  final client = ref.watch(realtimeClientProvider);
  final repo = LocalShoppingRepository(
    ref.watch(localStoreProvider).db,
    ShoppingApi(ref.watch(apiClientProvider).transport),
    familyId: ref.watch(activeFamilyProvider.select((f) => f?.id)),
    events: client.events,
    meId: () async {
      try {
        return await ref.read(myUserIdProvider.future);
      } catch (_) {
        return null;
      }
    },
  );
  client.registerCatchUp(repo);
  ref.onDispose(() {
    client.unregisterCatchUp(repo);
    repo.dispose();
  });
  return repo;
});

/// The list on screen; null when the phone has none yet and cannot make one.
final shoppingListIdProvider = FutureProvider<String?>(
  (ref) => ref.watch(shoppingRepositoryProvider).activeListId(),
);

/// Lines of the active list, live.
final shoppingItemsProvider = StreamProvider<List<ShoppingItem>>((ref) async* {
  final repo = ref.watch(shoppingRepositoryProvider);
  final id = await ref.watch(shoppingListIdProvider.future);
  if (id == null) {
    yield const [];
    return;
  }
  yield* repo.watch(id);
});
