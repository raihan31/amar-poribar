import 'dart:async';

import 'package:amar_poribar/data/database/database.dart';
import 'package:amar_poribar/data/database/local_store.dart';
import 'package:amar_poribar/data/sync/background_sync.dart';
import 'package:amar_poribar/data/sync/sync_scheduler.dart';
import 'package:amar_poribar/data/sync/sync_service.dart';
import 'package:amar_poribar/data/sync/sync_state.dart';
import 'package:fake_async/fake_async.dart';
import 'package:flutter_test/flutter_test.dart';

import 'fake_sync_api.dart';

class _Registrar implements BackgroundRegistrar {
  int periodic = 0;
  int cancelled = 0;
  @override
  Future<void> registerPeriodic() async => periodic++;
  @override
  Future<void> cancelAll() async => cancelled++;
}

void main() {
  test('three writes within 5 s cause one sync', () {
    fakeAsync((async) {
      var runs = 0;
      final s = SyncScheduler(
        state: SyncStateNotifier(),
        run: () async {
          runs++;
          return const SyncSummary(0, 0, []);
        },
      );
      s.requestSoon();
      async.elapse(const Duration(seconds: 2));
      s.requestSoon();
      async.elapse(const Duration(seconds: 2));
      s.requestSoon();
      async.elapse(const Duration(seconds: 4));
      expect(runs, 0);
      async.elapse(const Duration(seconds: 2));
      async.flushMicrotasks();
      expect(runs, 1);
      s.dispose();
    });
  });

  test('regaining connectivity triggers a run; going offline sets the state',
      () {
    fakeAsync((async) {
      final net = StreamController<bool>();
      var runs = 0;
      final state = SyncStateNotifier();
      final s = SyncScheduler(
        state: state,
        run: () async {
          runs++;
          return const SyncSummary(0, 0, []);
        },
        connectivity: net.stream,
      );
      unawaited(s.start());
      async.flushMicrotasks();
      expect(runs, 1); // app start
      net.add(true);
      async.flushMicrotasks();
      expect(runs, 1); // already online
      net.add(false);
      async.flushMicrotasks();
      expect(state.state.status, SyncStatus.offline);
      net.add(true);
      async.flushMicrotasks();
      expect(runs, 2);
      expect(state.state.status, SyncStatus.idle);
      s.dispose();
      net.close();
    });
  });

  test('registers the periodic job, cancels everything on sign-out', () async {
    final reg = _Registrar();
    final s = SyncScheduler(
      state: SyncStateNotifier(),
      run: () async => const SyncSummary(0, 0, []),
      background: reg,
    );
    await s.start();
    await s.cancelAll();
    expect(reg.periodic, 1);
    expect(reg.cancelled, 1);
    s.dispose();
  });

  test('only a sync push triggers a run', () {
    fakeAsync((async) {
      var runs = 0;
      final s = SyncScheduler(
        state: SyncStateNotifier(),
        run: () async {
          runs++;
          return const SyncSummary(0, 0, []);
        },
      );
      s.onPush('chat');
      async.flushMicrotasks();
      expect(runs, 0);
      s.onPush('sync');
      async.flushMicrotasks();
      expect(runs, 1);
      s.dispose();
    });
  });

  test('AC-23: offline write, connectivity event, server gets the row in 20 s',
      () async {
    final db = AppDatabase.memory();
    final store = await LocalStore.open(db);
    final api = FakeSyncApi()..offline = true;
    final service = SyncService(store, api);
    final net = StreamController<bool>();
    final s = SyncScheduler(
      state: SyncStateNotifier(),
      run: () => service.run('f1'),
      pendingCount: service.pendingCount,
      connectivity: net.stream,
      debounce: const Duration(milliseconds: 20),
    );
    store.onLocalWrite = s.requestSoon;
    await s.start();
    net.add(false);
    await Future<void>.delayed(Duration.zero);
    await store.addTransaction(id: 'w1', type: 'expense', amountPaisa: 500);
    await Future<void>.delayed(const Duration(milliseconds: 150));
    expect(api.received, isEmpty);
    api.offline = false;
    net.add(true);
    final sw = Stopwatch()..start();
    while (api.received.isEmpty && sw.elapsed < const Duration(seconds: 20)) {
      await Future<void>.delayed(const Duration(milliseconds: 20));
    }
    expect(api.received, ['w1']);
    s.dispose();
    await net.close();
    await db.close();
  });
}
