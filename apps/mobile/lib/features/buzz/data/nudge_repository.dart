import 'dart:async';

import 'package:drift/drift.dart';
import 'package:flutter/widgets.dart' show Locale;

import '../../../core/vibration/vibration_engine.dart';
import '../../../data/api/api_exception.dart';
import '../../../data/api/comms_api.dart';
import '../../../data/database/database.dart';
import '../../../data/realtime/frames.dart';

export '../../../core/vibration/vibration_engine.dart' show Intensity;

/// Delivery state of a buzz (FR-NUDGE-04). Only moves forward.
enum NudgeState {
  sent,
  delivered,
  seen,
  replied;

  /// Unknown values read as [sent].
  static NudgeState fromWire(String? v) => values.firstWhere(
        (s) => s.name == v,
        orElse: () => sent,
      );
}

/// Replies on the incoming card (FR-NUDGE-03).
enum NudgeReply { coming, later, call }

/// One buzz phrase of the catalogue (FR-NUDGE-01).
class Phrase {
  const Phrase({
    required this.id,
    required this.textBn,
    required this.textEn,
    this.sort = 0,
  });

  final String id;
  final String textBn;
  final String textEn;
  final int sort;

  String textFor(Locale locale) =>
      locale.languageCode == 'en' ? textEn : textBn;

  @override
  bool operator ==(Object other) =>
      other is Phrase &&
      other.id == id &&
      other.textBn == textBn &&
      other.textEn == textEn &&
      other.sort == sort;

  @override
  int get hashCode => Object.hash(id, textBn, textEn, sort);
}

/// One recipient's copy of a sent buzz.
class SentNudge {
  const SentNudge({
    required this.nudgeId,
    required this.recipientId,
    this.state = NudgeState.sent,
    this.quietNow = false,
  });

  final String nudgeId;
  final String recipientId;
  final NudgeState state;

  /// The recipient's quiet hours are on: no vibration or sound there (FR-NUDGE-06).
  final bool quietNow;
}

/// What `send` returns: one nudge per recipient.
class NudgeReceipt {
  const NudgeReceipt(this.nudges);
  final List<SentNudge> nudges;

  /// Recipients whose quiet hours apply now.
  List<String> get quietRecipients => [
        for (final n in nudges)
          if (n.quietNow) n.recipientId,
      ];
}

/// `429 nudge_rate_limited` (FR-NUDGE-05): more than 3 a minute or 20 an hour to one person.
class NudgeRateLimited implements Exception {
  const NudgeRateLimited();
  @override
  String toString() => 'nudge_rate_limited';
}

/// A buzz this phone received, as the incoming card (screen 6) shows it.
class IncomingNudge {
  const IncomingNudge({
    required this.nudgeId,
    required this.fromUserId,
    required this.phraseText,
    this.intensity = Intensity.medium,
  });

  final String nudgeId;
  final String fromUserId;

  /// The phrase as it was sent (Bangla), spoken and shown big.
  final String phraseText;
  final Intensity intensity;
}

/// Sending buzzes and following their state (T-MOB-41).
abstract class NudgeRepository {
  /// `POST /v1/families/:id/nudges`. Throws [NudgeRateLimited] on 429 and [ApiException]
  /// otherwise.
  Future<NudgeReceipt> send({
    required List<String> recipientIds,
    required String phraseId,
    required Intensity intensity,
  });

  /// The state of one buzz: the current value, then every change.
  Stream<NudgeState> watchState(String nudgeId);

  /// The received buzz [nudgeId], or null when this phone has no such buzz.
  Future<IncomingNudge?> incoming(String nudgeId);

  /// `POST /v1/nudges/:id/reply`.
  Future<void> reply(String nudgeId, NudgeReply reply);

  /// `POST /v1/nudges/:id/seen` (the card was opened).
  Future<void> markSeen(String nudgeId);

  /// The catalogue in order: the cached copy, refreshed from `GET /v1/nudge-phrases` at most once
  /// an hour (the server sends `max-age=3600`). Works offline from the seeded rows.
  Future<List<Phrase>> phrases();

  void dispose() {}
}

/// Buzzes kept in Drift (`nudge_log`, `nudge_phrases`), written through REST and the realtime
/// `nudge` / `nudge.state` frames. Not HLC-synced (DEC-14).
class LocalNudgeRepository implements NudgeRepository {
  LocalNudgeRepository(
    this._db,
    this._api, {
    required String? familyId,
    Stream<RealtimeEvent> events = const Stream.empty(),
    DateTime Function()? clock,
    this.phraseMaxAge = const Duration(hours: 1),
    this.locale = 'bn',
  })  : _familyId = familyId,
        _clock = clock ?? DateTime.now {
    _sub = events.listen(
      (e) => _enqueue(() => _onEvent(e)),
      onError: (Object _) {},
    );
  }

  static const phrasesFetchedKey = 'nudge_phrases_fetched_at';

  final AppDatabase _db;
  final CommsApi _api;
  final String? _familyId;
  final DateTime Function() _clock;
  final Duration phraseMaxAge;

  /// Locale of the `GET /v1/nudge-phrases` request; both texts are stored either way.
  final String locale;
  late final StreamSubscription<RealtimeEvent> _sub;
  Future<void> _queue = Future.value();

  /// Completes when every realtime event received so far has been applied.
  Future<void> get settled => _queue;

  Future<void> _enqueue(Future<void> Function() task) {
    final next = _queue.then((_) => task()).catchError((Object _) {});
    _queue = next;
    return next;
  }

  String _now() => _clock().toUtc().toIso8601String();

  Future<void> _onEvent(RealtimeEvent e) async {
    switch (e) {
      case NudgeStateEvent():
        await _advance(
          e.nudgeId,
          NudgeState.fromWire(e.state),
          reply: e.reply,
        );
      case NudgeEvent():
        await _db.into(_db.nudgeLog).insert(
              NudgeLogCompanion.insert(
                id: e.nudgeId,
                direction: 'received',
                otherUserId: e.from,
                phraseId: e.phraseId,
                phraseText: e.phrase.isNotEmpty
                    ? e.phrase
                    : await _phraseText(e.phraseId),
                intensity: Intensity.fromWire(e.intensity).name,
                state: NudgeState.delivered.name,
                createdAt: e.ts ?? _now(),
              ),
              mode: InsertMode.insertOrIgnore,
            );
      default:
        break;
    }
  }

  /// Moves a logged buzz forward to [to]; older states never overwrite newer ones.
  Future<void> _advance(String id, NudgeState to, {String? reply}) async {
    await _db.transaction(() async {
      final row = await (_db.select(_db.nudgeLog)
            ..where((n) => n.id.equals(id)))
          .getSingleOrNull();
      if (row == null) return;
      if (NudgeState.fromWire(row.state).index > to.index) return;
      await (_db.update(_db.nudgeLog)..where((n) => n.id.equals(id))).write(
        NudgeLogCompanion(
          state: Value(to.name),
          reply: reply == null ? const Value.absent() : Value(reply),
        ),
      );
    });
  }

  Future<String> _phraseText(String phraseId) async {
    final row = await (_db.select(_db.nudgePhrases)
          ..where((p) => p.id.equals(phraseId)))
        .getSingleOrNull();
    return row?.textBn ?? '';
  }

  @override
  Future<NudgeReceipt> send({
    required List<String> recipientIds,
    required String phraseId,
    required Intensity intensity,
  }) async {
    final familyId = _familyId;
    if (familyId == null) throw StateError('no active family');
    final Object? res;
    try {
      res = await _api.sendNudge(familyId, {
        'recipientIds': recipientIds,
        'phraseId': phraseId,
        'intensity': intensity.name,
      });
    } on ApiException catch (e) {
      if (e.status == 429 || e.code == 'nudge_rate_limited') {
        throw const NudgeRateLimited();
      }
      rethrow;
    }
    final receipt = NudgeReceipt(parseSentNudges(res));
    final text = await _phraseText(phraseId);
    final at = _now();
    await _db.batch((b) {
      for (final n in receipt.nudges) {
        b.insert(
          _db.nudgeLog,
          NudgeLogCompanion.insert(
            id: n.nudgeId,
            direction: 'sent',
            otherUserId: n.recipientId,
            phraseId: phraseId,
            phraseText: text,
            intensity: intensity.name,
            state: n.state.name,
            createdAt: at,
          ),
          mode: InsertMode.insertOrIgnore,
        );
      }
    });
    return receipt;
  }

  @override
  Stream<NudgeState> watchState(String nudgeId) =>
      (_db.select(_db.nudgeLog)..where((n) => n.id.equals(nudgeId)))
          .watchSingleOrNull()
          .where((r) => r != null)
          .map((r) => NudgeState.fromWire(r!.state))
          .distinct();

  @override
  Future<IncomingNudge?> incoming(String nudgeId) async {
    final row = await (_db.select(_db.nudgeLog)
          ..where((n) => n.id.equals(nudgeId) & n.direction.equals('received')))
        .getSingleOrNull();
    if (row == null) return null;
    return IncomingNudge(
      nudgeId: row.id,
      fromUserId: row.otherUserId,
      phraseText: row.phraseText,
      intensity: Intensity.fromWire(row.intensity),
    );
  }

  @override
  Future<void> reply(String nudgeId, NudgeReply reply) async {
    await _api.replyNudge(nudgeId, reply.name);
    await _advance(nudgeId, NudgeState.replied, reply: reply.name);
  }

  @override
  Future<void> markSeen(String nudgeId) async {
    await _api.markNudgeSeen(nudgeId);
    await _advance(nudgeId, NudgeState.seen);
  }

  @override
  Future<List<Phrase>> phrases() async {
    await _refreshPhrasesIfStale();
    final rows = await (_db.select(_db.nudgePhrases)
          ..orderBy([(p) => OrderingTerm.asc(p.sort)]))
        .get();
    return [
      for (final r in rows)
        Phrase(id: r.id, textBn: r.textBn, textEn: r.textEn, sort: r.sort),
    ];
  }

  Future<void> _refreshPhrasesIfStale() async {
    final meta = await (_db.select(_db.meta)
          ..where((m) => m.key.equals(phrasesFetchedKey)))
        .getSingleOrNull();
    final last = meta == null ? null : DateTime.tryParse(meta.value);
    if (last != null && _clock().difference(last) < phraseMaxAge) return;
    try {
      final fresh = await _api
          .nudgePhrases(locale: locale)
          .timeout(const Duration(seconds: 5));
      if (fresh.isEmpty) return; // never wipe the offline catalogue
      await _db.transaction(() async {
        await _db.delete(_db.nudgePhrases).go();
        await _db.batch((b) {
          b.insertAll(_db.nudgePhrases, [
            for (final p in fresh)
              NudgePhrasesCompanion.insert(
                id: p.id,
                textBn: p.textBn,
                textEn: p.textEn,
                sort: p.sort,
              ),
          ]);
          b.insert(
            _db.meta,
            MetaCompanion.insert(key: phrasesFetchedKey, value: _now()),
            mode: InsertMode.insertOrReplace,
          );
        });
      });
    } catch (_) {
      // Offline or not reachable: the cached (or seeded) catalogue stays.
    }
  }

  @override
  void dispose() => unawaited(_sub.cancel());
}

/// The send response: `{items:[{nudgeId, recipientId, state, quietNow}]}` (T-COMM-09) or
/// `{nudges:[{id, recipientId, state}]}`. Malformed rows are skipped.
List<SentNudge> parseSentNudges(Object? json) {
  final list = json is Map ? (json['items'] ?? json['nudges']) : json;
  if (list is! List) return const [];
  return [
    for (final x in list)
      if (x is Map &&
          (x['nudgeId'] ?? x['id']) is String &&
          x['recipientId'] is String)
        SentNudge(
          nudgeId: (x['nudgeId'] ?? x['id'])! as String,
          recipientId: x['recipientId'] as String,
          state: NudgeState.fromWire(x['state'] as String?),
          quietNow: x['quietNow'] == true,
        ),
  ];
}

/// In-memory buzzes for screen tests and previews, with the seven seeded phrases.
class FakeNudgeRepository implements NudgeRepository {
  FakeNudgeRepository({List<Phrase>? phrases, this.failWith})
      : _phrases = phrases ??
            [
              for (final (i, p) in kNudgePhraseSeeds.indexed)
                Phrase(id: p.$1, textBn: p.$2, textEn: p.$3, sort: i + 1),
            ];

  final List<Phrase> _phrases;

  /// Thrown by the next [send] calls (e.g. [NudgeRateLimited]).
  Object? failWith;

  /// Recipients whose quiet hours are on, reported back in the receipt.
  Set<String> quiet = {};

  /// Every [send] call, in order.
  final List<
          ({List<String> recipientIds, String phraseId, Intensity intensity})>
      sends = [];
  final List<(String, NudgeReply)> replies = [];
  final List<String> seen = [];
  final Map<String, NudgeState> _states = {};

  /// Received buzzes by id; tests add them here.
  final Map<String, IncomingNudge> received = {};
  final _changes = StreamController<void>.broadcast();
  int _seq = 0;

  /// Moves a buzz to [state], as a realtime `nudge.state` frame would.
  void setState(String nudgeId, NudgeState state) {
    _states[nudgeId] = state;
    _changes.add(null);
  }

  @override
  Future<NudgeReceipt> send({
    required List<String> recipientIds,
    required String phraseId,
    required Intensity intensity,
  }) async {
    sends.add(
      (recipientIds: recipientIds, phraseId: phraseId, intensity: intensity),
    );
    final err = failWith;
    if (err != null) throw err;
    return NudgeReceipt([
      for (final r in recipientIds)
        SentNudge(
          nudgeId: 'n${++_seq}',
          recipientId: r,
          quietNow: quiet.contains(r),
        ),
    ]);
  }

  @override
  Stream<NudgeState> watchState(String nudgeId) async* {
    yield _states[nudgeId] ?? NudgeState.sent;
    await for (final _ in _changes.stream) {
      yield _states[nudgeId] ?? NudgeState.sent;
    }
  }

  @override
  Future<IncomingNudge?> incoming(String nudgeId) async => received[nudgeId];

  @override
  Future<void> reply(String nudgeId, NudgeReply reply) async {
    replies.add((nudgeId, reply));
    setState(nudgeId, NudgeState.replied);
  }

  @override
  Future<void> markSeen(String nudgeId) async {
    seen.add(nudgeId);
    setState(nudgeId, NudgeState.seen);
  }

  @override
  Future<List<Phrase>> phrases() async => List.unmodifiable(_phrases);

  @override
  void dispose() {}
}
