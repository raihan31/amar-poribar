import 'dart:convert';

import '../api/api_client.dart';
import '../database/local_store.dart';
import 'reference_data_sync.dart';

class SyncSummary {
  final int pushed;
  final int pulled;
  final List<String> rejectedReasons;

  /// Reference data parts (budgets, members, ...) that could not be refreshed; their old cache stays.
  final List<String> referenceErrors;
  final SyncOutcome outcome;
  final String? error;
  const SyncSummary(
    this.pushed,
    this.pulled,
    this.rejectedReasons, [
    this.referenceErrors = const [],
    this.outcome = SyncOutcome.ok,
    this.error,
  ]);

  const SyncSummary.failed(this.outcome, [this.error])
      : pushed = 0,
        pulled = 0,
        rejectedReasons = const [],
        referenceErrors = const [];

  bool get ok => outcome == SyncOutcome.ok;
}

/// How a [SyncService.run] ended. `busy` means another sync (maybe in the background isolate) holds the lock.
enum SyncOutcome { ok, offline, unauthorized, error, busy }

/// Syncs the local database with apps/api (SRS FR-SYNC-05). The server is one more replica: it gets our
/// new changes, we get what we have not downloaded yet, and per record the greater HLC wins on both sides.
class SyncService {
  final LocalStore store;
  final ApiClient api;
  SyncService(
    this.store,
    this.api, {
    DateTime Function()? now,
    this.lockTimeout = const Duration(minutes: 2),
  }) : _now = now ?? DateTime.now;

  final DateTime Function() _now;
  final Duration lockTimeout;
  static const lockKey = 'sync_lock';

  /// Takes the cross-isolate lock kept in `Meta('sync_lock')` (epoch ms of the start). A lock older than
  /// [lockTimeout] is treated as left behind by a dead worker.
  Future<bool> _acquire() async {
    final held = int.tryParse(await store.getMeta(lockKey) ?? '');
    final nowMs = _now().millisecondsSinceEpoch;
    if (held != null && nowMs - held < lockTimeout.inMilliseconds) {
      return false;
    }
    await store.setMeta(lockKey, '$nowMs');
    return true;
  }

  Future<void> _release() => store.setMeta(lockKey, '0');

  /// Local changes the server has not got yet plus texts waiting for the AI (shown as "জমা আছে").
  Future<int> pendingCount() async {
    final pushedSeq = int.parse(await store.getMeta(_pushedKey) ?? '0');
    final batch = await store.changesAfter(
      pushedSeq,
      includePrivate: true,
      limit: 1000,
    );
    final queued =
        (await store.pending()).where((p) => p.status == 'queued').length;
    return batch.rows.length + queued;
  }

  /// Like [sync] but never throws: returns a [SyncSummary] whose `outcome` tells what happened.
  /// UI-triggered and worker-triggered runs never overlap.
  Future<SyncSummary> run(String familyId) async {
    if (!await _acquire()) return const SyncSummary.failed(SyncOutcome.busy);
    try {
      return await sync(familyId);
    } on ApiException catch (e) {
      if (e.isUnauthorized) {
        return SyncSummary.failed(SyncOutcome.unauthorized, e.message);
      }
      return SyncSummary.failed(
        e.status == 0 ? SyncOutcome.offline : SyncOutcome.error,
        e.message,
      );
    } catch (e) {
      return SyncSummary.failed(SyncOutcome.error, '$e');
    } finally {
      await _release();
    }
  }

  static const rejectedKey = 'sync_rejected';
  static const lastResultKey = 'sync_last_result';

  /// Keeps the rows the server refused (until the user fixes or deletes them) and the last run's counts.
  Future<void> recordResult(
    int pushed,
    int pulled,
    List<Map<String, String>> rejectedRows,
  ) async {
    await store.setMeta(lastResultKey, '$pushed,$pulled');
    if (rejectedRows.isEmpty) return;
    final byId = <String, Map<String, String>>{
      for (final r in await readRejected(store)) r['id']!: r,
    };
    for (final r in rejectedRows) {
      byId[r['id']!] = r;
    }
    await store.setMeta(rejectedKey, jsonEncode(byId.values.toList()));
  }

  static Future<List<Map<String, String>>> readRejected(
    LocalStore store,
  ) async {
    final raw = await store.getMeta(rejectedKey);
    if (raw == null || raw.isEmpty) return [];
    return [
      for (final r in jsonDecode(raw) as List)
        Map<String, String>.from(r as Map),
    ];
  }

  static const _pushedKey = 'server_pushed_seq';
  String _cursorKey(String familyId) => 'server_cursor:$familyId';

  /// Refresh the read-only copy of categories and accounts that entries refer to.
  Future<void> refreshReferenceData(String familyId) async {
    await store.replaceCategories(await api.categories(familyId));
    await store.replaceAccounts(await api.accounts(familyId));
  }

  /// Push local changes and pull remote ones until both sides are caught up.
  /// Throws [ApiException] when offline or rejected as a whole (for example a wrong device clock).
  Future<SyncSummary> sync(String familyId) async {
    var pushedSeq = int.parse(await store.getMeta(_pushedKey) ?? '0');
    var cursor = await store.getMeta(_cursorKey(familyId));
    var pushed = 0;
    var pulled = 0;
    final rejected = <String>[];
    final rejectedRows = <Map<String, String>>[];

    // Bounded so a misbehaving server cannot keep us looping.
    for (var round = 0; round < 50; round++) {
      // Private entries go to the server too: it only ever returns them to their creator.
      final batch =
          await store.changesAfter(pushedSeq, includePrivate: true, limit: 200);
      final res = await api.sync(familyId, store.nodeId, cursor, batch.rows);
      pushed += batch.rows.length;
      rejected.addAll(res.rejected.map((r) => r.reason));
      rejectedRows.addAll(
        res.rejected
            .where((r) => r.id != null)
            .map((r) => {'id': r.id!, 'reason': r.reason}),
      );
      pushedSeq = batch.lastSeq;

      // Anything we already had pushed does not need to go back to the server after we merge the reply.
      final nothingLeftToPush = !batch.more;
      pulled += await store.applyChanges(res.changes);
      if (nothingLeftToPush) pushedSeq = await store.currentSeq();

      cursor = res.cursor;
      await store.setMeta(_pushedKey, '$pushedSeq');
      await store.setMeta(_cursorKey(familyId), cursor);
      if (!res.more && !batch.more) break;
    }
    // F4 lists rejected rows and the last result in plain words (FR-SYNC-07).
    await recordResult(pushed, pulled, rejectedRows);
    // FR-SYNC-08: refresh the cached reference data after every successful ledger sync.
    final referenceErrors =
        await ReferenceDataSync(api, store).refresh(familyId);
    return SyncSummary(pushed, pulled, rejected, referenceErrors);
  }
}
