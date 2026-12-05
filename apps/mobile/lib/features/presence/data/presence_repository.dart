import 'dart:async';

import 'package:flutter/widgets.dart' show Locale;

import '../../../core/l10n/relative_time.dart' as rt;
import '../../../data/api/api_transport.dart';
import '../../../data/realtime/catch_up.dart';
import '../../../data/realtime/realtime_client.dart';

/// Whether a family member is online (FR-PRES-01, DEC-15).
///
/// Wire shape `{userId, online, lastSeen?}` (`lastSeen` ISO 8601) or, from
/// `GET /v1/families/:id/presence`, `{userId, online, lastSeenBucket}`. A hidden user is
/// `online:false` with no last seen (the server's `earlier` bucket shows no words either).
class Presence {
  const Presence({
    required this.userId,
    required this.online,
    this.lastSeen,
    this.lastSeenBucket,
    this.quietNow = false,
  });

  final String userId;
  final bool online;

  /// When the user was last online, if the server told us. Shown only as words.
  final DateTime? lastSeen;

  /// `now` | `today_morning` | `today_noon` | `today_evening` | `yesterday` | `earlier`.
  final String? lastSeenBucket;

  /// The member's quiet hours apply now (FR-NUDGE-06): a buzz will not vibrate or sound. Sent
  /// per member by `GET /v1/families/:id/presence`; false when absent.
  final bool quietNow;

  /// Null when [json] is not a presence row.
  static Presence? fromJson(Object? json) {
    if (json is! Map) return null;
    final userId = json['userId'];
    final online = json['online'];
    if (userId is! String || userId.isEmpty || online is! bool) return null;
    final seen = json['lastSeen'] ?? json['lastSeenAt'];
    final bucket = json['lastSeenBucket'];
    return Presence(
      userId: userId,
      online: online,
      lastSeen: online || seen is! String ? null : DateTime.tryParse(seen),
      lastSeenBucket: online || bucket is! String ? null : bucket,
      quietNow: json['quietNow'] == true,
    );
  }

  /// "Last seen" in words, or null when there is nothing to show (online, hidden, or long ago
  /// without a time).
  String? lastSeenWords(Locale locale, {DateTime? now}) {
    if (online) return null;
    final seen = lastSeen;
    if (seen != null) return rt.lastSeenWords(seen, locale, now: now);
    final bucket = lastSeenBucket;
    return bucket == null ? null : rt.lastSeenBucketWords(bucket, locale);
  }

  @override
  bool operator ==(Object other) =>
      other is Presence &&
      other.userId == userId &&
      other.online == online &&
      other.lastSeen == lastSeen &&
      other.lastSeenBucket == lastSeenBucket &&
      other.quietNow == quietNow;

  @override
  int get hashCode =>
      Object.hash(userId, online, lastSeen, lastSeenBucket, quietNow);
}

/// Who in the active family is online, and my own "hide my presence" switch (FR-PRES-02).
abstract class PresenceRepository {
  /// userId → presence; the current map first, then every change.
  Stream<Map<String, Presence>> watch();

  /// Sends `presence.hide {hidden}` now, or on the next connect when offline.
  Future<void> setHidden(bool hidden);

  /// Reloads the list from the server (`GET /v1/families/:id/presence`).
  Future<void> refresh();

  void dispose();
}

/// `GET /v1/families/:id/presence`: `{items:[…]}` or a bare list.
Future<List<Presence>> fetchPresence(ApiTransport t, String familyId) async {
  final r = await t.send('GET', '/v1/families/$familyId/presence');
  final list = r is Map ? r['items'] : r;
  if (list is! List) return const [];
  return [
    for (final x in list)
      if (Presence.fromJson(x) case final p?) p,
  ];
}

/// Initial state from the REST list, then [PresenceEvent]s from the socket. Reloads the list
/// after every (re)connect and after someone goes offline (the event carries no "last seen",
/// and a hidden user also arrives as offline: the server decides what may be shown).
class RealtimePresenceRepository implements PresenceRepository {
  RealtimePresenceRepository({
    required RealtimeClient client,
    Future<List<Presence>> Function()? fetch,
  })  : _client = client,
        _fetch = fetch {
    _sub = client.events.listen(_onEvent);
    _catchUp = CatchUpFn(_onConnected);
    client.registerCatchUp(_catchUp);
  }

  final RealtimeClient _client;
  final Future<List<Presence>> Function()? _fetch;
  late final StreamSubscription<RealtimeEvent> _sub;
  late final CatchUp _catchUp;
  final _changes = StreamController<Map<String, Presence>>.broadcast();

  Map<String, Presence> _state = const {};

  /// Bumped on every event; a fetch that started before an event never overwrites that user.
  int _gen = 0;
  final Map<String, int> _eventGen = {};
  Future<void>? _inFlight;
  bool _again = false;

  /// A hide/show change not yet acknowledged by the server.
  bool? _pendingHidden;
  bool _disposed = false;

  /// The current map (for tests and synchronous reads).
  Map<String, Presence> get current => _state;

  @override
  Stream<Map<String, Presence>> watch() => Stream.multi((c) {
        c.add(_state);
        final s = _changes.stream.listen(c.add);
        c.onCancel = s.cancel;
      });

  void _emit(Map<String, Presence> next) {
    if (_disposed) return;
    _state = Map.unmodifiable(next);
    _changes.add(_state);
  }

  void _onEvent(RealtimeEvent e) {
    if (e is! PresenceEvent) return;
    _eventGen[e.userId] = ++_gen;
    _emit({
      ..._state,
      e.userId: Presence(userId: e.userId, online: e.online),
    });
    if (!e.online) unawaited(refresh());
  }

  Future<void> _onConnected() async {
    final hidden = _pendingHidden;
    if (hidden != null) await _sendHidden(hidden);
    await refresh();
  }

  @override
  Future<void> refresh() {
    if (_fetch == null || _disposed) return Future.value();
    if (_inFlight != null) {
      _again = true;
      return _inFlight!;
    }
    return _inFlight = _load().whenComplete(() {
      _inFlight = null;
      if (_again && !_disposed) {
        _again = false;
        unawaited(refresh());
      }
    });
  }

  Future<void> _load() async {
    final startGen = _gen;
    final List<Presence> rows;
    try {
      rows = await _fetch!();
    } catch (_) {
      return; // offline or not reachable: keep what we have; the next connect retries
    }
    final next = <String, Presence>{..._state};
    for (final p in rows) {
      // A live event newer than this request wins over the list.
      if ((_eventGen[p.userId] ?? 0) > startGen) continue;
      next[p.userId] = p;
    }
    _emit(next);
  }

  @override
  Future<void> setHidden(bool hidden) async {
    _pendingHidden = hidden;
    await _sendHidden(hidden);
  }

  Future<void> _sendHidden(bool hidden) async {
    try {
      await _client.send(ClientFrame.presenceHide(hidden: hidden));
      if (_pendingHidden == hidden) _pendingHidden = null;
    } on RealtimeError {
      // Offline or refused: kept in _pendingHidden and sent again on the next connect.
    } on AckTimeout {
      // Same as offline.
    }
  }

  @override
  void dispose() {
    if (_disposed) return;
    _disposed = true;
    _client.unregisterCatchUp(_catchUp);
    unawaited(_sub.cancel());
    unawaited(_changes.close());
  }
}

/// In-memory presence for tests and previews.
class FakePresenceRepository implements PresenceRepository {
  FakePresenceRepository([Map<String, Presence> initial = const {}])
      : _state = Map.of(initial);

  Map<String, Presence> _state;
  final _changes = StreamController<Map<String, Presence>>.broadcast();

  /// Values passed to [setHidden], in order.
  final List<bool> hiddenCalls = [];
  int refreshCount = 0;

  /// Replaces one user's presence, as a live event would.
  void put(Presence p) {
    _state = {..._state, p.userId: p};
    _changes.add(Map.unmodifiable(_state));
  }

  @override
  Stream<Map<String, Presence>> watch() => Stream.multi((c) {
        c.add(Map.unmodifiable(_state));
        final s = _changes.stream.listen(c.add);
        c.onCancel = s.cancel;
      });

  @override
  Future<void> setHidden(bool hidden) async => hiddenCalls.add(hidden);

  @override
  Future<void> refresh() async => refreshCount++;

  @override
  void dispose() {}
}
