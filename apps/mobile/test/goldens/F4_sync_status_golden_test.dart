// ignore_for_file: file_names
import 'package:amar_poribar/data/sync/peer_sync_engine.dart';
import 'package:amar_poribar/data/sync/sync_state.dart';
import 'package:amar_poribar/features/home/state/home_providers.dart';
import 'package:amar_poribar/features/sync/data/sync_status_repository.dart';
import 'package:amar_poribar/features/sync/state/sync_status_providers.dart';
import 'package:amar_poribar/features/sync/ui/sync_status_screen.dart';

import 'golden_config.dart';

/// Board: SyncStatus.dc.html (offline, one phone found, one searching, one queued text).
void main() {
  goldenScreen(
    'F4_sync_status',
    const SyncStatusScreen(),
    overrides: [
      syncStatusRepositoryProvider.overrideWithValue(
        FakeSyncStatusRepository(
          nearby: const [
            NearbyDevice('e1', 'আম্মুর ফোন', '', NearbyStatus.connected),
            NearbyDevice('e2', 'দাদির ফোন', '', NearbyStatus.searching),
          ],
          nearbyOn: true,
          queued: const [
            QueuedAiItem('q1', '', QueuedAiStatus.queued),
          ],
        ),
      ),
      syncStateProvider.overrideWith(
        (ref) => SyncStateNotifier(
          const SyncState(status: SyncStatus.offline, pendingCount: 3),
        ),
      ),
      homeClockProvider.overrideWithValue(() => DateTime.utc(2026, 11, 9, 12)),
    ],
    acTag: 'AC-25',
  );
}
