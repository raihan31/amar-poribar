import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:uuid/uuid.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

import 'backoff.dart';
import 'catch_up.dart';
import 'frames.dart';

export 'frames.dart';

/// Socket state shown to the UI.
enum RealtimeStatus { connecting, online, offline }

/// The server did not acknowledge a frame in time.
class AckTimeout implements Exception {
  const AckTimeout(this.frameType);
  final String frameType;
  @override
  String toString() => 'AckTimeout($frameType)';
}

/// The server refused a frame (`err`), or the socket is not usable (`offline`,
/// `disconnected`).
class RealtimeError implements Exception {
  const RealtimeError(this.code);
  final String code;
  @override
  String toString() => 'RealtimeError($code)';
}

/// Opens a new socket to `GET /v1/ws`. Tests pass `FakeRealtimeServer.connect`.
typedef SocketConnector = WebSocketChannel Function();

/// The one realtime socket of the app (SRS §5.4): buzz, chat, presence, shopping and call
/// signalling all arrive here.
///
/// - Sends `auth` first on every connection; on `err unauthorized` refreshes the token once and
///   re-authenticates with `auth.refresh`.
/// - Heartbeat: `ping` every 25 s; no `pong` within 10 s means the socket is dead.
/// - Reconnects with [nextDelay] (1, 2, 4 … 30 s with jitter); the attempt count resets after
///   30 s online.
/// - After every successful (re)connect it runs every registered [CatchUp] so what was missed
///   offline is fetched by cursor.
///
/// Tokens and message bodies are never logged (this class does not log at all).
class RealtimeClient {
  RealtimeClient({
    required SocketConnector connector,
    required Future<String?> Function() accessToken,
    required Future<String?> Function(String rejected) refreshToken,
    required Future<String> Function() deviceId,
    String? familyId,
    Iterable<CatchUp> catchUps = const [],
    Random? random,
    this.heartbeatEvery = const Duration(seconds: 25),
    this.pongTimeout = const Duration(seconds: 10),
    this.stableAfter = const Duration(seconds: 30),
  })  : _connector = connector,
        _accessToken = accessToken,
        _refreshToken = refreshToken,
        _deviceId = deviceId,
        _familyId = familyId,
        _random = random ?? Random(),
        _catchUps = [...catchUps];

  final SocketConnector _connector;
  final Future<String?> Function() _accessToken;
  final Future<String?> Function(String rejected) _refreshToken;
  final Future<String> Function() _deviceId;
  final Random _random;
  final List<CatchUp> _catchUps;

  final Duration heartbeatEvery;
  final Duration pongTimeout;
  final Duration stableAfter;

  final _events = StreamController<RealtimeEvent>.broadcast();
  final _statusCtl = StreamController<RealtimeStatus>.broadcast();
  final _pending = <String, Completer<void>>{};

  RealtimeStatus _status = RealtimeStatus.offline;
  String? _familyId;
  bool _wanted = false;
  bool _disposed = false;
  int _gen = 0;
  int _attempt = 0;
  WebSocketChannel? _socket;
  StreamSubscription<dynamic>? _sub;
  Timer? _retry;
  Timer? _heartbeat;
  Timer? _pongWait;
  Timer? _stable;
  String? _token;
  String? _authId;
  bool _refreshTried = false;

  /// Every frame the server sent that this client understands. Unknown types are dropped.
  Stream<RealtimeEvent> get events => _events.stream;

  /// Changes of [currentStatus].
  Stream<RealtimeStatus> get status => _statusCtl.stream;

  RealtimeStatus get currentStatus => _status;

  /// The family the socket is subscribed to.
  String? get familyId => _familyId;

  /// Number of the next reconnect attempt (0 after 30 s online). For tests and diagnostics.
  int get attempt => _attempt;

  void registerCatchUp(CatchUp c) {
    if (!_catchUps.contains(c)) _catchUps.add(c);
  }

  void unregisterCatchUp(CatchUp c) => _catchUps.remove(c);

  /// Opens the socket and keeps it open (reconnecting) until [disconnect]. When already
  /// waiting for a retry, tries again at once. Does nothing while connecting or online.
  Future<void> connect() async {
    if (_disposed) throw StateError('RealtimeClient disposed');
    if (_wanted && _status != RealtimeStatus.offline) return;
    _wanted = true;
    _retry?.cancel();
    _retry = null;
    await _open();
  }

  /// Network came back: skip the remaining backoff wait.
  Future<void> reconnectNow() async {
    if (!_wanted || _status != RealtimeStatus.offline) return;
    _attempt = 0;
    await connect();
  }

  /// Closes the socket and stops reconnecting.
  Future<void> disconnect() async {
    _wanted = false;
    _gen++;
    _retry?.cancel();
    _retry = null;
    _teardown(closeCode: 1000);
    _failPending('disconnected');
    _setStatus(RealtimeStatus.offline);
  }

  /// Follows the active family: a new `auth` frame moves the subscriptions.
  Future<void> switchFamily(String? familyId) async {
    if (familyId == _familyId) return;
    _familyId = familyId;
    if (_status != RealtimeStatus.online) return;
    final gen = _gen;
    final token = await _safe(_accessToken);
    final device = await _safe(_deviceId);
    if (gen != _gen || token == null || device == null) return;
    _token = token;
    _refreshTried = false;
    _authId = _newId();
    _write(
      ClientFrame.auth(token: token, deviceId: device, familyId: _familyId)
          .toJson(id: _authId),
    );
  }

  /// Sends [f] with a new UUIDv4 `id`. Frames the server acknowledges complete on the
  /// matching `ack`; throws [RealtimeError] on `err` and [AckTimeout] after [ackTimeout].
  /// `ping` and `typing` complete once written. Throws `RealtimeError('offline')` when the
  /// socket is not open.
  Future<void> send(
    ClientFrame f, {
    Duration ackTimeout = const Duration(seconds: 10),
  }) async {
    if (_status != RealtimeStatus.online || _socket == null) {
      throw const RealtimeError('offline');
    }
    final id = _newId();
    if (!f.expectsAck) {
      _write(f.toJson(id: id));
      return;
    }
    final c = Completer<void>();
    _pending[id] = c;
    _write(f.toJson(id: id));
    try {
      await c.future.timeout(ackTimeout);
    } on TimeoutException {
      throw AckTimeout(f.type);
    } finally {
      _pending.remove(id);
    }
  }

  Future<void> dispose() async {
    if (_disposed) return;
    await disconnect();
    _disposed = true;
    await _events.close();
    await _statusCtl.close();
  }

  // --- connection ----------------------------------------------------------------------------

  Future<void> _open() async {
    final gen = ++_gen;
    _setStatus(RealtimeStatus.connecting);
    final token = await _safe(_accessToken);
    final device = await _safe(_deviceId);
    if (gen != _gen || !_wanted) return;
    if (token == null) {
      // Signed out: nothing to connect with until the next connect().
      _wanted = false;
      _setStatus(RealtimeStatus.offline);
      return;
    }
    if (device == null) {
      _scheduleRetry();
      return;
    }
    WebSocketChannel? ch;
    try {
      ch = _connector();
      await ch.ready;
    } catch (_) {
      if (ch != null) unawaited(ch.sink.close().catchError((Object _) {}));
      if (gen == _gen && _wanted) _scheduleRetry();
      return;
    }
    if (gen != _gen || !_wanted) {
      unawaited(ch.sink.close(1000).catchError((Object _) {}));
      return;
    }
    final socket = ch;
    _socket = socket;
    _sub = socket.stream.listen(
      _onData,
      onError: (Object _) {},
      onDone: () => _onClosed(gen, socket.closeCode),
    );
    _token = token;
    _refreshTried = false;
    _authId = _newId();
    _write(
      ClientFrame.auth(token: token, deviceId: device, familyId: _familyId)
          .toJson(id: _authId),
    );
    _setStatus(RealtimeStatus.online);
    _heartbeat = Timer.periodic(heartbeatEvery, (_) => _ping(gen));
    _stable = Timer(stableAfter, () => _attempt = 0);
    _runCatchUps();
  }

  void _ping(int gen) {
    if (gen != _gen) return;
    _write(ClientFrame.ping().toJson());
    _pongWait ??= Timer(pongTimeout, () => _dead(gen));
  }

  /// No `pong` in time: drop this socket and reconnect.
  void _dead(int gen) {
    if (gen != _gen) return;
    _gen++;
    _teardown(closeCode: 4000);
    _failPending('disconnected');
    if (_wanted) _scheduleRetry();
  }

  void _onClosed(int gen, int? code) {
    if (gen != _gen) return;
    _gen++;
    _teardown();
    _failPending('disconnected');
    if (!_wanted) {
      _setStatus(RealtimeStatus.offline);
      return;
    }
    // 4401: the server did not accept our auth in time; get a fresh token before retrying.
    final rejected = _token;
    if (code == 4401 && rejected != null) {
      unawaited(_safe(() => _refreshToken(rejected)));
    }
    _scheduleRetry();
  }

  void _scheduleRetry() {
    _setStatus(RealtimeStatus.offline);
    _retry?.cancel();
    final delay = nextDelay(_attempt, _random);
    _attempt++;
    _retry = Timer(delay, () {
      _retry = null;
      if (_wanted && !_disposed) unawaited(_open());
    });
  }

  /// Stops timers and closes the socket without waiting for the close handshake.
  void _teardown({int? closeCode}) {
    _heartbeat?.cancel();
    _heartbeat = null;
    _pongWait?.cancel();
    _pongWait = null;
    _stable?.cancel();
    _stable = null;
    final sub = _sub;
    final socket = _socket;
    _sub = null;
    _socket = null;
    if (sub != null) unawaited(sub.cancel());
    if (socket != null) {
      unawaited(
        Future<void>.sync(() => socket.sink.close(closeCode))
            .catchError((Object _) {}),
      );
    }
  }

  // --- frames --------------------------------------------------------------------------------

  void _onData(dynamic data) {
    if (data is! String) return;
    final Object? decoded;
    try {
      decoded = jsonDecode(data);
    } on FormatException {
      return;
    }
    if (decoded is! Map<String, dynamic>) return;
    final e = RealtimeEvent.parse(decoded);
    if (e == null) return;
    switch (e) {
      case PongEvent():
        _pongWait?.cancel();
        _pongWait = null;
      case AckEvent(:final id):
        final c = _pending.remove(id);
        if (c != null && !c.isCompleted) c.complete();
      case ErrEvent(:final id, :final code):
        final c = id == null ? null : _pending.remove(id);
        if (c != null && !c.isCompleted) c.completeError(RealtimeError(code));
        if (code == 'unauthorized' && (id == null || id == _authId)) {
          unawaited(_onUnauthorized());
        }
      default:
        break;
    }
    if (!_events.isClosed) _events.add(e);
  }

  /// `err unauthorized` for our auth: refresh once, then `auth.refresh`; a second refusal
  /// stops the socket until the next [connect] (the session layer handles the sign-in).
  Future<void> _onUnauthorized() async {
    final gen = _gen;
    final rejected = _token;
    if (_refreshTried || rejected == null) {
      await _giveUp(gen);
      return;
    }
    _refreshTried = true;
    final next = await _safe(() => _refreshToken(rejected));
    if (gen != _gen) return;
    if (next == null) {
      await _giveUp(gen);
      return;
    }
    _token = next;
    _authId = _newId();
    _write(ClientFrame.authRefresh(next).toJson(id: _authId));
  }

  Future<void> _giveUp(int gen) async {
    if (gen != _gen) return;
    await disconnect();
  }

  void _write(Map<String, Object?> frame) {
    final s = _socket;
    if (s == null) return;
    s.sink.add(jsonEncode(frame));
  }

  void _runCatchUps() {
    for (final c in List.of(_catchUps)) {
      unawaited(
        Future<void>.sync(c.catchUp).catchError((Object _) {
          // A failed catch-up is retried on the next reconnect or screen refresh.
        }),
      );
    }
  }

  void _failPending(String code) {
    final all = List.of(_pending.values);
    _pending.clear();
    for (final c in all) {
      if (!c.isCompleted) c.completeError(RealtimeError(code));
    }
  }

  void _setStatus(RealtimeStatus s) {
    if (_status == s) return;
    _status = s;
    if (!_statusCtl.isClosed) _statusCtl.add(s);
  }

  static String _newId() => const Uuid().v4();

  static Future<T?> _safe<T>(Future<T> Function() f) async {
    try {
      return await f();
    } catch (_) {
      return null;
    }
  }
}
