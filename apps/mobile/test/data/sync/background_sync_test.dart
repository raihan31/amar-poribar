import 'package:amar_poribar/data/database/database.dart';
import 'package:amar_poribar/data/database/local_store.dart';
import 'package:amar_poribar/data/sync/background_sync.dart';
import 'package:amar_poribar/data/sync/sync_service.dart';
import 'package:flutter_test/flutter_test.dart';

import 'fake_sync_api.dart';

void main() {
  late LocalStore store;
  late FakeSyncApi api;
  var flushed = 0;

  setUp(() async {
    store = await LocalStore.open(AppDatabase.memory());
    await store.setMeta('active_family', 'f1');
    await store.addTransaction(id: 't1', type: 'expense', amountPaisa: 100);
    api = FakeSyncApi();
    flushed = 0;
  });

  BackgroundSyncJob job() => BackgroundSyncJob(
        store: store,
        api: api,
        flushOutbox: () async => flushed++,
      );

  test('success pushes the row, flushes the outbox and returns true', () async {
    expect(await runBackgroundSync(job()), isTrue);
    expect(api.received, ['t1']);
    expect(flushed, 1);
    expect(await store.getMeta(SyncService.lockKey), '0');
  });

  test('network error returns false so WorkManager retries with back-off',
      () async {
    api.offline = true;
    expect(await runBackgroundSync(job()), isFalse);
    expect(await store.getMeta(kSessionExpiredMeta), isNull);
  });

  test('401 returns true and writes the session_expired flag', () async {
    api.unauthorized = true;
    expect(await runBackgroundSync(job()), isTrue);
    expect(await store.getMeta(kSessionExpiredMeta), '1');
  });

  test('a fresh sync lock held by the app makes the worker step aside',
      () async {
    await store.setMeta(
      SyncService.lockKey,
      '${DateTime.now().millisecondsSinceEpoch}',
    );
    expect(await runBackgroundSync(job()), isTrue);
    expect(api.calls, 0);
  });

  test('a lock older than 2 minutes is ignored', () async {
    final old = DateTime.now().subtract(const Duration(minutes: 3));
    await store.setMeta(SyncService.lockKey, '${old.millisecondsSinceEpoch}');
    expect(await runBackgroundSync(job()), isTrue);
    expect(api.calls, 1);
  });

  test('no active family and no families: nothing to do, true', () async {
    final empty = await LocalStore.open(AppDatabase.memory());
    expect(
      await runBackgroundSync(BackgroundSyncJob(store: empty, api: api)),
      isTrue,
    );
    expect(api.calls, 0);
  });
}
