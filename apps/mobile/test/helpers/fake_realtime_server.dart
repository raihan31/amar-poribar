/// In-memory stand-in for the realtime socket `GET /v1/ws` (SRS §5.4), used until T-COMM-02
/// lands and by every screen test that needs live events.
///
/// Usage:
/// ```dart
/// final server = FakeRealtimeServer();
/// final client = RealtimeClient(connector: server.connect, ...);
/// await client.connect();
/// server.serverSend({'t': 'presence', 'userId': 'u2', 'online': true});
/// expect(server.framesOfType('auth'), hasLength(1));
/// ```
/// Each `connect()` makes a new client/server channel pair; `serverSend` goes to every open
/// one, so two clients joined to one server see each other's events. Delivery is through
/// microtasks, so it works inside `fake_async`. For screen tests use [realtimeFakes].
library;

import 'dart:async';
import 'dart:convert';

import 'package:amar_poribar/app/push_wiring.dart';
import 'package:amar_poribar/data/realtime/realtime_providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:stream_channel/stream_channel.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

/// Overrides that put [server] behind `realtimeClientProvider` in a screen test:
/// ```dart
/// final server = FakeRealtimeServer();
/// await pumpApp(t, const ChatScreen(), overrides: realtimeFakes(server));
/// server.serverSend({'t': 'typing', 'conversationId': 'c1', 'userId': 'u2'});
/// await t.pump();
/// ```
/// [deviceId] replaces the Drift-backed device id so no database call is needed. The socket
/// opens when the client has an access token (override `tokenStoreProvider`) and something
/// calls `connect()` or watches `realtimeLifecycleProvider` while signed in.
List<Override> realtimeFakes(
  FakeRealtimeServer server, {
  String deviceId = 'test-device',
}) =>
    [
      realtimeConnectorProvider.overrideWithValue(server.connect),
      connectivityChangesProvider.overrideWithValue(const Stream.empty()),
      deviceIdProvider.overrideWithValue(() async => deviceId),
    ];

class FakeRealtimeServer {
  FakeRealtimeServer({this.autoAck = true, this.autoPong = true});

  /// Acknowledge every client frame that carries an `id` (except `ping` and `typing`).
  bool autoAck;

  /// Answer `ping` with `pong`.
  bool autoPong;

  /// When true, new connections fail to open (`ready` throws).
  bool refuse = false;

  /// `auth` / `auth.refresh` frames with one of these tokens get `err unauthorized`.
  final Set<String> rejectTokens = {};

  /// Every frame any client sent, decoded, in order (also those sent on closed sockets).
  final List<Map<String, dynamic>> frames = [];

  /// Number of `connect()` calls (including refused ones).
  int connectCount = 0;

  /// Sees every client frame after it is recorded (e.g. `FakeCallRelay` routing `call.*`).
  void Function(FakeServerSocket from, Map<String, dynamic> frame)?
      onClientFrame;

  final List<FakeServerSocket> _open = [];

  /// Sockets currently open.
  List<FakeServerSocket> get openSockets => List.unmodifiable(_open);
  bool get hasClient => _open.isNotEmpty;

  /// Frames of one type, e.g. `framesOfType('ping')`.
  List<Map<String, dynamic>> framesOfType(String t) => [
        for (final f in frames)
          if (f['t'] == t) f,
      ];

  /// Opens a new client channel; pass as `RealtimeClient(connector: server.connect)`.
  WebSocketChannel connect() {
    connectCount++;
    final s = FakeServerSocket._(this, refused: refuse);
    if (!refuse) _open.add(s);
    return s;
  }

  /// Sends [event] (an envelope map, `t` required) to every open client.
  void serverSend(Map<String, Object?> event) {
    for (final s in List.of(_open)) {
      s.serverSend(event);
    }
  }

  /// Acknowledges the client frame [id].
  void ack(String id) => serverSend({'t': 'ack', 'id': id});

  /// Refuses the client frame [id] (or the connection, when null) with [code].
  void err(String? id, String code) =>
      serverSend({'t': 'err', if (id != null) 'id': id, 'code': code});

  /// Closes every open socket from the server side, as a dropped network would.
  void dropAll({int code = 1006}) {
    for (final s in List.of(_open)) {
      s.drop(code: code);
    }
  }

  void _receive(FakeServerSocket from, Object? data) {
    final j = jsonDecode(data as String) as Map<String, dynamic>;
    frames.add(j);
    onClientFrame?.call(from, j);
    final t = j['t'];
    final id = j['id'] as String?;
    if (t == 'ping') {
      if (autoPong) from.serverSend({'t': 'pong'});
      return;
    }
    if ((t == 'auth' || t == 'auth.refresh') &&
        rejectTokens.contains(j['token'])) {
      from.serverSend({
        't': 'err',
        if (id != null) 'id': id,
        'code': 'unauthorized',
      });
      return;
    }
    if (autoAck && id != null && t != 'typing') {
      from.serverSend({'t': 'ack', 'id': id});
    }
  }

  void _closed(FakeServerSocket s) => _open.remove(s);
}

/// One side of the in-memory pair: the client reads [stream] and writes [sink].
class FakeServerSocket
    with StreamChannelMixin<dynamic>
    implements WebSocketChannel {
  FakeServerSocket._(this._server, {required bool refused})
      : ready = refused
            ? Future<void>.error(
                WebSocketChannelException('connection refused'),
              )
            : Future<void>.value() {
    if (refused) {
      ready.ignore();
      _closedByServer = true;
      closeCode = 1006;
      _in.close();
    }
    _sink = _FakeSink(this);
  }

  final FakeRealtimeServer _server;
  final _in = StreamController<dynamic>();
  late final _FakeSink _sink;
  bool _closedByServer = false;

  @override
  final Future<void> ready;

  @override
  String? get protocol => null;

  @override
  int? closeCode;

  @override
  String? closeReason;

  bool get isClosed => _in.isClosed;

  @override
  Stream<dynamic> get stream => _in.stream;

  @override
  WebSocketSink get sink => _sink;

  /// Sends one frame to this client only.
  void serverSend(Map<String, Object?> event) {
    if (_in.isClosed) return;
    final text = jsonEncode(event);
    scheduleMicrotask(() {
      if (!_in.isClosed) _in.add(text);
    });
  }

  /// Closes from the server side.
  void drop({int code = 1006, String? reason}) {
    if (_in.isClosed) return;
    _closedByServer = true;
    closeCode = code;
    closeReason = reason;
    _server._closed(this);
    _in.close();
  }

  void _clientSend(Object? data) {
    if (_in.isClosed) return;
    scheduleMicrotask(() => _server._receive(this, data));
  }

  void _clientClose(int? code, String? reason) {
    if (!_closedByServer) {
      closeCode = code;
      closeReason = reason;
    }
    _server._closed(this);
    if (!_in.isClosed) _in.close();
  }
}

class _FakeSink implements WebSocketSink {
  _FakeSink(this._socket);
  final FakeServerSocket _socket;
  final _done = Completer<void>();

  @override
  void add(Object? data) => _socket._clientSend(data);

  @override
  void addError(Object error, [StackTrace? stackTrace]) {}

  @override
  Future<void> addStream(Stream<Object?> stream) => stream.forEach(add);

  @override
  Future<void> close([int? closeCode, String? closeReason]) {
    _socket._clientClose(closeCode, closeReason);
    if (!_done.isCompleted) _done.complete();
    return _done.future;
  }

  @override
  Future<void> get done => _done.future;
}
