import 'dart:async';
import 'dart:convert';

import '../../../data/database/local_store.dart';
import '../../../data/sync/p2p_transport.dart';
import '../../../data/sync/peer_sync_engine.dart';
import '../../../data/sync/sync_service.dart';

enum QueuedAiStatus { queued, ready, failed }

/// One text waiting for the AI (or its proposed entry), FR-SYNC-03.
class QueuedAiItem {
  final String id;
  final String text;
  final QueuedAiStatus status;
  final String? error;
  const QueuedAiItem(this.id, this.text, this.status, [this.error]);
}

/// A row the server refused: `duplicate_trx_id`, `forbidden` or `unknown_reference`.
class RejectedRow {
  final String id;
  final String reason;
  const RejectedRow(this.id, this.reason);
}

class LastSyncResult {
  final int pushed;
  final int pulled;
  const LastSyncResult(this.pushed, this.pulled);
}

/// What the F4 screen needs from sync. The real one reads the local database and runs the engine.
abstract class SyncStatusRepository {
  Stream<List<QueuedAiItem>> watchQueued();
  Future<void> deleteQueued(String id);

  Stream<List<RejectedRow>> watchRejected();
  Future<void> dismissRejected(String id);

  Stream<LastSyncResult?> watchLastResult();

  /// Sync with the server now.
  Future<void> syncNow();

  // ---- nearby phones (FR-SYNC-04) ----
  Stream<List<NearbyDevice>> watchNearby();
  bool get nearbyOn;

  /// Switch nearby sync on or off. False when it could not start.
  Future<bool> setNearby(bool on);

  /// The person said the code does (or does not) match the one on the other phone.
  void answerCode(String deviceId, bool matches);
  Future<void> syncWith(String deviceId);
}

class LocalSyncStatusRepository implements SyncStatusRepository {
  LocalSyncStatusRepository({
    required this.store,
    required this.service,
    required this.familyId,
    required this.transport,
  });

  final LocalStore store;
  final SyncService service;
  final String? Function() familyId;
  final P2pTransport Function() transport;

  PeerSyncEngine? _engine;
  final _answers = <String, Completer<bool>>{};

  @override
  Stream<List<QueuedAiItem>> watchQueued() => store.watchPending().map(
        (rows) => [
          for (final p in rows)
            QueuedAiItem(
              p.id,
              _text(p.rawText, p.draftJson),
              switch (p.status) {
                'ready' => QueuedAiStatus.ready,
                'failed' => QueuedAiStatus.failed,
                _ => QueuedAiStatus.queued,
              },
              p.error,
            ),
        ],
      );

  String _text(String raw, String? draft) {
    if (draft == null) return raw;
    try {
      final note = (jsonDecode(draft) as Map)['note'];
      if (note is String && note.isNotEmpty) return note;
    } catch (_) {}
    return raw;
  }

  @override
  Future<void> deleteQueued(String id) => store.deletePending(id);

  @override
  Stream<List<RejectedRow>> watchRejected() =>
      store.watchMeta(SyncService.rejectedKey).map((raw) {
        if (raw == null || raw.isEmpty) return const <RejectedRow>[];
        return [
          for (final r in jsonDecode(raw) as List)
            RejectedRow(
              (r as Map)['id'] as String,
              r['reason'] as String,
            ),
        ];
      });

  @override
  Future<void> dismissRejected(String id) async {
    final rows = await SyncService.readRejected(store);
    rows.removeWhere((r) => r['id'] == id);
    await store.setMeta(SyncService.rejectedKey, jsonEncode(rows));
  }

  @override
  Stream<LastSyncResult?> watchLastResult() =>
      store.watchMeta(SyncService.lastResultKey).map((raw) {
        final parts = raw?.split(',');
        if (parts == null || parts.length != 2) return null;
        return LastSyncResult(
          int.tryParse(parts[0]) ?? 0,
          int.tryParse(parts[1]) ?? 0,
        );
      });

  @override
  Future<void> syncNow() async {
    final id = familyId();
    if (id != null) await service.run(id);
  }

  @override
  bool get nearbyOn => _engine != null;

  @override
  Stream<List<NearbyDevice>> watchNearby() =>
      _engine?.nearbyDevices ?? Stream.value(const <NearbyDevice>[]);

  @override
  Future<bool> setNearby(bool on) async {
    if (!on) {
      await _engine?.stop();
      _engine = null;
      return true;
    }
    final id = familyId();
    if (id == null || _engine != null) return _engine != null;
    final engine = PeerSyncEngine(
      store: store,
      transport: transport(),
      familyId: id,
      approve: (peer) {
        final c = Completer<bool>();
        _answers[peer.id] = c;
        return c.future;
      },
    );
    try {
      await engine.start();
    } catch (_) {
      return false;
    }
    _engine = engine;
    return true;
  }

  @override
  void answerCode(String deviceId, bool matches) {
    _answers.remove(deviceId)?.complete(matches);
  }

  @override
  Future<void> syncWith(String deviceId) async => _engine?.syncWith(deviceId);
}

/// In-memory stand-in for tests and goldens.
class FakeSyncStatusRepository implements SyncStatusRepository {
  FakeSyncStatusRepository({
    List<QueuedAiItem> queued = const [],
    List<RejectedRow> rejected = const [],
    LastSyncResult? last,
    List<NearbyDevice> nearby = const [],
    bool nearbyOn = false,
  })  : _queued = List.of(queued),
        _rejected = List.of(rejected),
        _last = last,
        _nearby = List.of(nearby),
        _on = nearbyOn;

  final List<QueuedAiItem> _queued;
  final List<RejectedRow> _rejected;
  final LastSyncResult? _last;
  List<NearbyDevice> _nearby;
  bool _on;

  final _q = StreamController<void>.broadcast();
  final answers = <String, bool>{};
  final syncedWith = <String>[];
  int syncNowCalls = 0;

  Stream<T> _live<T>(T Function() read) async* {
    yield read();
    await for (final _ in _q.stream) {
      yield read();
    }
  }

  @override
  Stream<List<QueuedAiItem>> watchQueued() => _live(() => List.of(_queued));

  @override
  Future<void> deleteQueued(String id) async {
    _queued.removeWhere((e) => e.id == id);
    _q.add(null);
  }

  @override
  Stream<List<RejectedRow>> watchRejected() => _live(() => List.of(_rejected));

  @override
  Future<void> dismissRejected(String id) async {
    _rejected.removeWhere((e) => e.id == id);
    _q.add(null);
  }

  @override
  Stream<LastSyncResult?> watchLastResult() => _live(() => _last);

  @override
  Future<void> syncNow() async => syncNowCalls++;

  @override
  Stream<List<NearbyDevice>> watchNearby() => _live(() => List.of(_nearby));

  @override
  bool get nearbyOn => _on;

  @override
  Future<bool> setNearby(bool on) async {
    _on = on;
    if (!on) _nearby = [];
    _q.add(null);
    return true;
  }

  @override
  void answerCode(String deviceId, bool matches) {
    answers[deviceId] = matches;
    _nearby = [
      for (final d in _nearby)
        if (d.id != deviceId)
          d
        else if (matches)
          d.withStatus(NearbyStatus.connected),
    ];
    _q.add(null);
  }

  @override
  Future<void> syncWith(String deviceId) async => syncedWith.add(deviceId);
}
