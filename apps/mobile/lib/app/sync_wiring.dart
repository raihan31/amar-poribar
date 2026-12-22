import 'dart:async';

import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/auth/session_manager.dart';
import '../data/realtime/realtime_providers.dart';
import '../data/sync/background_sync.dart';
import '../data/sync/sync_scheduler.dart';
import '../data/sync/sync_service.dart';
import '../data/sync/sync_state.dart';
import '../features/family/state/active_family.dart';
import '../presentation/providers/auth_provider.dart';
import '../presentation/providers/providers.dart';

/// Which registrar the scheduler uses; tests override it with a recorder.
final backgroundRegistrarProvider =
    Provider<BackgroundRegistrar>((_) => WorkmanagerRegistrar());

/// The app's sync scheduler (FR-SYNC-06). Local writes ask it for a debounced run.
final syncSchedulerProvider = Provider<SyncScheduler>((ref) {
  final store = ref.watch(localStoreProvider);
  final service = ref.watch(syncServiceProvider);
  final scheduler = SyncScheduler(
    state: ref.read(syncStateProvider.notifier),
    run: () async {
      final id = ref.read(activeFamilyProvider)?.id ??
          await store.getMeta('active_family');
      if (id == null) return const SyncSummary(0, 0, []);
      return service.run(id);
    },
    pendingCount: service.pendingCount,
    connectivity: ref.watch(connectivityChangesProvider),
    background: ref.watch(backgroundRegistrarProvider),
  );
  store.onLocalWrite = scheduler.requestSoon;
  ref.onDispose(() {
    store.onLocalWrite = null;
    scheduler.dispose();
  });
  return scheduler;
});

/// Starts syncing while signed in, syncs again on resume, and cancels all work on sign-out.
/// Also turns the worker's `session_expired` flag into the F6 screen.
final syncWiringProvider = Provider<void>((ref) {
  final scheduler = ref.watch(syncSchedulerProvider);
  final store = ref.watch(localStoreProvider);
  final session = ref.watch(sessionManagerProvider);

  Future<void> checkExpired() async {
    if (await store.getMeta(kSessionExpiredMeta) == '1') {
      await store.setMeta(kSessionExpiredMeta, '0');
      await session.markExpired();
    }
  }

  void onState(SessionState s) {
    if (s == SessionState.signedIn) {
      unawaited(scheduler.start());
    } else {
      unawaited(scheduler.cancelAll());
    }
  }

  final observer = _ResumeObserver(() {
    unawaited(checkExpired());
    if (session.state == SessionState.signedIn) scheduler.onResume();
  });
  WidgetsBinding.instance.addObserver(observer);
  final sub = session.states.listen(onState);
  ref.onDispose(() {
    WidgetsBinding.instance.removeObserver(observer);
    sub.cancel();
  });
  unawaited(checkExpired());
  onState(session.state);
});

class _ResumeObserver with WidgetsBindingObserver {
  _ResumeObserver(this.onResume);
  final void Function() onResume;
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) onResume();
  }
}
