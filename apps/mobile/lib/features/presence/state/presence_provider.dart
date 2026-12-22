import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../data/realtime/realtime_providers.dart';
import '../../../presentation/providers/auth_provider.dart';
import '../../family/state/active_family.dart';
import '../../family/state/family_providers.dart';
import '../../settings/state/preferences_controller.dart';
import '../data/presence_repository.dart';

export '../data/presence_repository.dart' show Presence;

/// Loads `GET /v1/families/:id/presence` for the active family; null when there is none.
/// Tests override it.
final presenceFetchProvider =
    Provider<Future<List<Presence>> Function()?>((ref) {
  final familyId = ref.watch(activeFamilyProvider.select((f) => f?.id));
  if (familyId == null) return null;
  final transport = ref.watch(apiClientProvider).transport;
  return () => fetchPresence(transport, familyId);
});

/// The real repository over the app's socket; tests use `FakePresenceRepository`.
final presenceRepositoryProvider = Provider<PresenceRepository>((ref) {
  final repo = RealtimePresenceRepository(
    client: ref.watch(realtimeClientProvider),
    fetch: ref.watch(presenceFetchProvider),
  );
  ref.onDispose(repo.dispose);
  unawaited(repo.refresh());
  return repo;
});

final _presenceMapProvider = StreamProvider<Map<String, Presence>>(
  (ref) => ref.watch(presenceRepositoryProvider).watch(),
);

/// userId → presence for everyone the server told us about. My own entry follows my
/// "hide my presence" switch: I see myself the way the family sees me.
final presenceProvider = Provider<Map<String, Presence>>((ref) {
  final map = ref.watch(_presenceMapProvider).valueOrNull ?? const {};
  final me = ref.watch(myUserIdProvider).valueOrNull;
  if (me == null) return map;
  final hidden = ref.watch(preferencesProvider.select((p) => p.hidePresence));
  return {...map, me: Presence(userId: me, online: !hidden)};
});

/// One member's presence, or null when unknown.
final memberPresenceProvider = Provider.family<Presence?, String>(
  (ref, userId) => ref.watch(presenceProvider)[userId],
);

/// Sends `presence.hide` whenever my "hide my presence" preference changes (FR-PRES-02).
/// Watched once from the app widget.
final presenceHideWiringProvider = Provider<void>((ref) {
  ref.listen<bool>(
    preferencesProvider.select((p) => p.hidePresence),
    (prev, next) {
      if (prev == null || prev == next) return;
      unawaited(ref.read(presenceRepositoryProvider).setHidden(next));
    },
  );
});
