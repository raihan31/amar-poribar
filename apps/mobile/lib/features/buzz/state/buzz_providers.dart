import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../data/api/api_providers.dart';
import '../../../data/realtime/realtime_providers.dart';
import '../../../presentation/providers/providers.dart';
import '../../family/state/active_family.dart';
import '../data/nudge_repository.dart';

export '../data/nudge_repository.dart';

/// Buzzes of the active family (T-MOB-41), rebuilt when the family changes. Tests override it
/// with [FakeNudgeRepository].
final nudgeRepositoryProvider = Provider<NudgeRepository>((ref) {
  final repo = LocalNudgeRepository(
    ref.watch(localStoreProvider).db,
    ref.watch(commsApiProvider),
    familyId: ref.watch(activeFamilyProvider.select((f) => f?.id)),
    events: ref.watch(realtimeClientProvider).events,
  );
  ref.onDispose(repo.dispose);
  return repo;
});

/// The phrase catalogue for screen 2 (cached, seeded offline).
final nudgePhrasesProvider = FutureProvider<List<Phrase>>(
  (ref) => ref.watch(nudgeRepositoryProvider).phrases(),
);

/// The state of one sent buzz (FR-NUDGE-04).
final nudgeStateProvider = StreamProvider.family<NudgeState, String>(
  (ref, nudgeId) => ref.watch(nudgeRepositoryProvider).watchState(nudgeId),
);
