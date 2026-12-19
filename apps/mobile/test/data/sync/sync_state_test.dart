import 'package:amar_poribar/data/sync/sync_state.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('starts idle and empty', () {
    final n = SyncStateNotifier();
    expect(n.state.status, SyncStatus.idle);
    expect(n.state.pendingCount, 0);
    expect(n.state.lastSyncedAt, isNull);
  });

  test('syncing -> success keeps time and pending count, clears the error', () {
    final n = SyncStateNotifier();
    n.failed('boom');
    expect(n.state.status, SyncStatus.error);
    expect(n.state.lastError, 'boom');
    n.started();
    expect(n.state.status, SyncStatus.syncing);
    final at = DateTime.utc(2026, 12, 1);
    n.succeeded(at, pending: 2);
    expect(n.state.status, SyncStatus.idle);
    expect(n.state.lastSyncedAt, at);
    expect(n.state.pendingCount, 2);
    expect(n.state.lastError, isNull);
  });

  test('offline keeps the last synced time and the pending count', () {
    final n = SyncStateNotifier();
    n.succeeded(DateTime.utc(2026, 12, 1), pending: 0);
    n.setPending(3);
    n.wentOffline();
    expect(n.state.status, SyncStatus.offline);
    expect(n.state.pendingCount, 3);
    expect(n.state.lastSyncedAt, isNotNull);
  });

  test('a skipped run leaves offline and error as they were', () {
    final n = SyncStateNotifier();
    n.wentOffline();
    n.skipped();
    expect(n.state.status, SyncStatus.offline);
    n.started();
    n.skipped();
    expect(n.state.status, SyncStatus.idle);
  });
}
