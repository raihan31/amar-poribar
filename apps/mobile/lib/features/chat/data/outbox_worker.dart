import 'dart:async';

import 'package:drift/drift.dart';

import '../../../data/api/api_exception.dart';
import '../../../data/database/database.dart';
import '../../../domain/models/api/comms.dart';

/// Starts a one-shot timer; tests pass a recorder instead of waiting.
typedef OutboxTimer = Timer Function(Duration delay, void Function() run);

/// Sends `outbox_messages` to the server (FR-CHAT-02, FR-CHAT-06, AC-18; T-MOB-40).
///
/// * Rows go out in `createdAt` order **per conversation**. A row that cannot be sent now
///   (offline, 5xx, 401, 408, 423, 429) stops its own conversation only; other conversations
///   carry on, and the worker tries again after a back-off of [minBackoff] doubling up to
///   [maxBackoff].
/// * The body carries the row's client id (`{id: clientId, body}`), so a retry never makes a
///   second message. `409` means the server already has that client id: treated as sent.
/// * Any other 4xx refuses the message for good: [onRejected] marks it failed (the bubble then
///   offers "আবার পাঠান").
///
/// [wake] runs a pass now (after each enqueue, on app start, on connectivity change and on
/// every realtime reconnect); passes never overlap.
class OutboxWorker {
  OutboxWorker(
    this._db, {
    required Future<Message> Function(OutboxMessageRow row) send,
    required Future<void> Function(OutboxMessageRow row, Message? server)
        onSent,
    required Future<void> Function(OutboxMessageRow row) onRejected,
    this.minBackoff = const Duration(seconds: 2),
    this.maxBackoff = const Duration(seconds: 60),
    OutboxTimer? timer,
  })  : _send = send,
        _onSent = onSent,
        _onRejected = onRejected,
        _timer = timer ?? Timer.new;

  final AppDatabase _db;
  final Future<Message> Function(OutboxMessageRow row) _send;
  final Future<void> Function(OutboxMessageRow row, Message? server) _onSent;
  final Future<void> Function(OutboxMessageRow row) _onRejected;
  final OutboxTimer _timer;
  final Duration minBackoff;
  final Duration maxBackoff;

  Future<void>? _running;
  bool _again = false;
  bool _disposed = false;
  Timer? _retry;
  int _failedPasses = 0;

  /// Delay of the retry that is scheduled now, or null.
  Duration? get scheduledRetry => _retry == null ? null : _nextDelay;
  Duration? _nextDelay;

  /// Completes when the pass in progress (if any) is done.
  Future<void> get idle => _running ?? Future.value();

  /// Runs a pass now (or right after the one in progress). Completes when the queue has been
  /// worked through as far as it can be at the moment.
  Future<void> wake() {
    if (_disposed) return Future.value();
    _retry?.cancel();
    _retry = null;
    _again = true;
    return _running ??= _loop().whenComplete(() => _running = null);
  }

  Future<void> _loop() async {
    var blocked = false;
    while (_again && !_disposed) {
      _again = false;
      blocked = await _pass();
    }
    if (_disposed) return;
    if (blocked) {
      _failedPasses++;
      _schedule();
    } else {
      _failedPasses = 0;
    }
  }

  /// Back-off: 2 s, 4 s, 8 s … capped at 60 s.
  Duration _delay() {
    final shift = (_failedPasses - 1).clamp(0, 30);
    final ms = minBackoff.inMilliseconds * (1 << shift);
    return ms >= maxBackoff.inMilliseconds
        ? maxBackoff
        : Duration(milliseconds: ms);
  }

  void _schedule() {
    final d = _delay();
    _nextDelay = d;
    _retry?.cancel();
    _retry = _timer(d, () {
      _retry = null;
      unawaited(wake());
    });
  }

  /// One pass over the queue. True when some conversation is still blocked.
  Future<bool> _pass() async {
    final rows = await (_db.select(_db.outboxMessages)
          ..orderBy([
            (t) => OrderingTerm.asc(t.createdAt),
            (t) => OrderingTerm.asc(t.clientId),
          ]))
        .get();
    final byConversation = <String, List<OutboxMessageRow>>{};
    for (final r in rows) {
      (byConversation[r.conversationId] ??= []).add(r);
    }
    var blocked = false;
    for (final queue in byConversation.values) {
      if (_disposed) return false;
      if (!await _sendConversation(queue)) blocked = true;
    }
    return blocked;
  }

  /// Sends one conversation's queue in order. False when it stopped at a row that cannot be
  /// sent now.
  Future<bool> _sendConversation(List<OutboxMessageRow> queue) async {
    for (final r in queue) {
      // Deleted (or retried) meanwhile?
      final still = await (_db.select(_db.outboxMessages)
            ..where((t) => t.clientId.equals(r.clientId)))
          .getSingleOrNull();
      if (still == null) continue;
      try {
        final m = await _send(still);
        await _onSent(still, m);
      } on ApiException catch (e) {
        if (e.status == 409) {
          await _onSent(still, null);
        } else if (isPermanent(e)) {
          await _onRejected(still);
        } else {
          await _noteAttempt(still, e.code ?? 'http_${e.status}');
          return false;
        }
      } catch (e) {
        await _noteAttempt(still, e.runtimeType.toString());
        return false;
      }
    }
    return true;
  }

  /// Refused for good: a 4xx other than 401 (token refresh), 408, 409 (already stored), 423
  /// and 429 (try later).
  static bool isPermanent(ApiException e) =>
      e.status >= 400 &&
      e.status < 500 &&
      !const {401, 408, 409, 423, 429}.contains(e.status);

  Future<void> _noteAttempt(OutboxMessageRow r, String error) =>
      (_db.update(_db.outboxMessages)
            ..where((t) => t.clientId.equals(r.clientId)))
          .write(
        OutboxMessagesCompanion(
          attempts: Value(r.attempts + 1),
          lastError: Value(error),
        ),
      );

  void dispose() {
    _disposed = true;
    _retry?.cancel();
    _retry = null;
  }
}
