import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/money/money_format.dart';
import '../../../data/sync/nearby_transport.dart';
import '../../../data/sync/peer_sync_engine.dart' show NearbyDevice;
import '../../../l10n/gen/app_localizations.dart';
import '../../../presentation/providers/auth_provider.dart';
import '../../../presentation/providers/providers.dart';
import '../../family/state/active_family.dart';
import '../../settings/ui/profile_screen.dart' show dayPeriod;
import '../data/sync_status_repository.dart';

/// The F4 repository. Tests override it with [FakeSyncStatusRepository].
final syncStatusRepositoryProvider = Provider<SyncStatusRepository>((ref) {
  final repo = LocalSyncStatusRepository(
    store: ref.watch(localStoreProvider),
    service: ref.watch(syncServiceProvider),
    familyId: () => ref.read(activeFamilyProvider)?.id,
    transport: () => NearbyTransport(),
  );
  return repo;
});

final queuedAiProvider = StreamProvider<List<QueuedAiItem>>(
  (ref) => ref.watch(syncStatusRepositoryProvider).watchQueued(),
);

final rejectedRowsProvider = StreamProvider<List<RejectedRow>>(
  (ref) => ref.watch(syncStatusRepositoryProvider).watchRejected(),
);

final lastSyncResultProvider = StreamProvider<LastSyncResult?>(
  (ref) => ref.watch(syncStatusRepositoryProvider).watchLastResult(),
);

final nearbyDevicesProvider = StreamProvider<List<NearbyDevice>>(
  (ref) => ref.watch(syncStatusRepositoryProvider).watchNearby(),
);

/// A count in the user's chosen digits.
String countText(NumeralStyle style, int n) =>
    style == NumeralStyle.bangla ? toBanglaDigits('$n') : '$n';

/// "আজ সকালে"-style words for [at]; never an exact time (FR-SYNC-07).
String lastSyncWords(AppLocalizations l10n, DateTime at, DateTime now) {
  // Both are Asia/Dhaka wall clocks.
  final today = DateTime(now.year, now.month, now.day);
  final day = DateTime(at.year, at.month, at.day);
  final diff = today.difference(day).inDays;
  if (diff <= 0) return l10n.sync_whenToday(dayPeriod(l10n, at.hour));
  if (diff == 1) return l10n.sync_whenYesterday;
  return l10n.sync_whenEarlier;
}
