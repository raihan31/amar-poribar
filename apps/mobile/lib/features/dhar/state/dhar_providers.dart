import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../presentation/providers/auth_provider.dart';
import '../../../presentation/providers/providers.dart';
import '../../family/state/active_family.dart';
import '../../family/state/family_providers.dart';
import '../data/dhar_repository.dart';

export '../data/dhar_repository.dart';

/// Dhar of the active family (T-MOB-66). Tests override it with [FakeDharRepository].
final dharRepositoryProvider = Provider<DharRepository>((ref) {
  return LocalDharRepository(
    ref.watch(localStoreProvider).db,
    DharApi(ref.watch(apiClientProvider).transport),
    familyId: ref.watch(activeFamilyProvider.select((f) => f?.id)),
    meId: () async {
      try {
        return await ref.read(myUserIdProvider.future);
      } catch (_) {
        return null;
      }
    },
  );
});

/// Every entry, live.
final dharEntriesProvider = StreamProvider<List<DharEntry>>(
  (ref) => ref.watch(dharRepositoryProvider).watch(),
);

/// "Today" for status words; tests override it.
final dharTodayProvider = Provider<DateTime>((ref) {
  final d = DateTime.now().toUtc().add(const Duration(hours: 6)); // Asia/Dhaka
  return DateTime.utc(d.year, d.month, d.day);
});
