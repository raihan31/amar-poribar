import 'dart:async';

import 'background_sync.dart';
import 'sync_service.dart';
import 'sync_state.dart';

/// Decides when a sync runs (FR-SYNC-06): app start, resume, network regained, after local writes
/// (debounced), manually, on a `sync` push, and every 15 minutes through WorkManager. Never throws
/// and never blocks the UI; overlapping runs are folded into one.
class SyncScheduler {
  SyncScheduler({
    required Future<SyncSummary> Function() run,
    required this.state,
    Future<int> Function()? pendingCount,
    Stream<bool>? connectivity,
    BackgroundRegistrar? background,
    this.debounce = const Duration(seconds: 5),
    DateTime Function()? now,
  })  : _run = run,
        _pending = pendingCount,
        _connectivity = connectivity,
        _background = background,
        _now = now ?? DateTime.now;

  final Future<SyncSummary> Function() _run;
  final Future<int> Function()? _pending;
  final Stream<bool>? _connectivity;
  final BackgroundRegistrar? _background;
  final SyncStateNotifier state;
  final Duration debounce;
  final DateTime Function() _now;

  Timer? _timer;
  StreamSubscription<bool>? _sub;
  Future<void>? _running;
  bool _again = false;
  bool _disposed = false;
  bool? _online;

  /// App start: listens for network changes, registers the periodic job and syncs once.
  Future<void> start() async {
    _sub ??= _connectivity?.listen(_onConnectivity, onError: (Object _) {});
    unawaited(registerPeriodic());
    unawaited(runNow());
  }

  void _onConnectivity(bool online) {
    final regained = online && _online == false;
    _online = online;
    if (!online) {
      state.wentOffline();
    } else if (regained) {
      unawaited(runNow());
    }
  }

  void onResume() => requestSoon();

  /// A `sync` push arrived.
  void onPush(String type) {
    if (type == 'sync') unawaited(runNow());
  }

  /// Runs after [debounce]; more calls inside the window push it back, so a burst of writes syncs once.
  void requestSoon() {
    if (_disposed) return;
    _timer?.cancel();
    _timer = Timer(debounce, () {
      _timer = null;
      unawaited(runNow());
    });
  }

  Future<void> registerPeriodic() async {
    try {
      await _background?.registerPeriodic();
    } catch (_) {}
  }

  /// Sign-out: stop the timers and cancel all WorkManager work.
  Future<void> cancelAll() async {
    _timer?.cancel();
    _timer = null;
    try {
      await _background?.cancelAll();
    } catch (_) {}
  }

  /// Syncs now. A call during a run asks for one more pass afterwards.
  Future<void> runNow() {
    if (_disposed) return Future.value();
    _timer?.cancel();
    _timer = null;
    final running = _running;
    if (running != null) {
      _again = true;
      return running;
    }
    return _running = _loop().whenComplete(() => _running = null);
  }

  Future<void> _loop() async {
    do {
      _again = false;
      await _once();
    } while (_again && !_disposed);
  }

  Future<void> _once() async {
    state.started();
    try {
      final s = await _run();
      final pending = await _safePending();
      switch (s.outcome) {
        case SyncOutcome.ok:
          state.succeeded(_now(), pending: pending);
        case SyncOutcome.offline:
          state.wentOffline();
          if (pending != null) state.setPending(pending);
        case SyncOutcome.unauthorized:
          state.failed(s.error ?? 'unauthorized');
        case SyncOutcome.error:
          state.failed(s.error ?? 'error');
        case SyncOutcome.busy:
          state.skipped();
      }
    } catch (e) {
      state.failed('$e');
    }
  }

  Future<int?> _safePending() async {
    try {
      return await _pending?.call();
    } catch (_) {
      return null;
    }
  }

  void dispose() {
    _disposed = true;
    _timer?.cancel();
    _sub?.cancel();
  }
}
