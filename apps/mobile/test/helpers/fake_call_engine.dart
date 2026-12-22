/// Test doubles for calls (T-MOB-68): [FakeCallEngine] (a loopback media engine that "connects"
/// once SDP and ICE candidates were exchanged), [FakeTurnServer] (issues and checks TURN
/// credentials the way coturn's REST secret does) and [FakeCallRelay] (the server side of the
/// `call.*` frames of T-COMM-17 on top of [FakeRealtimeServer]).
///
/// Two clients on one [FakeRealtimeServer] with a [FakeCallRelay] and a [FakeCallEngine] each
/// complete a whole call:
/// ```dart
/// final server = FakeRealtimeServer();
/// final relay = FakeCallRelay(server, users: {'tok-a': 'a', 'tok-b': 'b'});
/// ```
library;

import 'dart:async';

import 'package:amar_poribar/core/rtc/call_engine.dart';
import 'package:amar_poribar/core/rtc/quality_monitor.dart';
import 'package:amar_poribar/domain/models/api/comms.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart' show RTCVideoRenderer;

import 'fake_realtime_server.dart';

/// coturn stand-in: hands out `{expiry}:{userId}` usernames with a credential and accepts only
/// credentials it issued and did not [revokeAll].
class FakeTurnServer {
  FakeTurnServer({this.ttlSeconds = 3600});

  final int ttlSeconds;
  final _issued = <String, String>{};
  int _n = 0;

  /// `GET /v1/rtc/ice` for [userId].
  IceServers issue(String userId) {
    final username = '${1767000000 + ttlSeconds}:$userId';
    final credential = 'cred-${++_n}';
    _issued[username] = credential;
    return IceServers(
      ttlSeconds: ttlSeconds,
      iceServers: [
        const IceServer(urls: ['stun:turn.test:3478']),
        IceServer(
          urls: const [
            'turn:turn.test:3478?transport=udp',
            'turns:turn.test:5349?transport=tcp',
          ],
          username: username,
          credential: credential,
        ),
      ],
    );
  }

  /// Credentials stop working (wrong secret, expired): TURN allocation fails.
  void revokeAll() => _issued.clear();

  /// True when one of [servers] is a TURN server with a credential this server issued.
  bool accepts(List<IceServer> servers) => servers.any(
        (s) =>
            s.urls.any((u) => u.startsWith('turn')) &&
            s.username != null &&
            _issued[s.username] == s.credential,
      );
}

/// Loopback engine. SDP is `fake;gen=<n>;tracks=audio,video`; the connection goes `connected`
/// once both descriptions are set and a remote candidate of the current ICE generation arrived,
/// then [RemoteTrackAdded] for each track the other side offered. With credentials [turn] does
/// not accept, it goes `failed` instead.
class FakeCallEngine implements CallEngine {
  FakeCallEngine({this.turn, this.name = 'peer'});

  final FakeTurnServer? turn;
  final String name;

  final _events = StreamController<CallEngineEvent>.broadcast();
  final monitor = QualityMonitor();

  bool started = false;
  bool ended = false;
  bool? video;
  List<IceServer> servers = const [];
  bool micEnabled = true;
  bool cameraEnabled = true;
  int cameraSwitches = 0;
  int offers = 0;
  int iceRestarts = 0;

  /// While true the engine does not (re)connect.
  bool holdConnection = false;

  /// Tracks this side sends.
  final localTracks = <String>[];

  /// Tracks received from the other side.
  final remoteTracks = <String>{};

  /// Candidates received, in order.
  final remoteCandidates = <IceCandidate>[];

  CallConnectionState state = CallConnectionState.connecting;

  int _gen = 0;
  bool _localSet = false;
  bool _remoteSet = false;
  bool _gotCandidate = false;
  List<String> _offeredTracks = const [];
  RTCVideoRenderer? _local;
  RTCVideoRenderer? _remote;

  @override
  Stream<CallEngineEvent> get events => _events.stream;

  @override
  Stream<CallQuality> get quality => monitor.quality;

  @override
  RTCVideoRenderer get local => _local ??= RTCVideoRenderer();

  @override
  RTCVideoRenderer get remote => _remote ??= RTCVideoRenderer();

  @override
  Future<void> start({
    required bool video,
    required List<IceServer> servers,
  }) async {
    if (servers.isEmpty) throw ArgumentError('no ICE servers');
    started = true;
    this.video = video;
    this.servers = servers;
    monitor.setVideo(video);
    localTracks
      ..clear()
      ..addAll(['audio', if (video) 'video']);
  }

  @override
  Future<SessionDescription> createOffer({bool iceRestart = false}) async {
    _requireStarted();
    offers++;
    if (iceRestart) {
      iceRestarts++;
      _newGeneration();
    }
    _localSet = true;
    _sendCandidate();
    return SessionDescription(type: 'offer', sdp: _sdp());
  }

  @override
  Future<SessionDescription> createAnswer(SessionDescription offer) async {
    _requireStarted();
    final gen = _parseGen(offer.sdp);
    if (gen != _gen) {
      _gen = gen;
      _gotCandidate = false;
      _setState(CallConnectionState.connecting);
    }
    _offeredTracks = _parseTracks(offer.sdp);
    _remoteSet = true;
    _localSet = true;
    _sendCandidate();
    _maybeConnect();
    return SessionDescription(type: 'answer', sdp: _sdp());
  }

  @override
  Future<void> setRemoteAnswer(SessionDescription answer) async {
    _requireStarted();
    _offeredTracks = _parseTracks(answer.sdp);
    _remoteSet = true;
    _maybeConnect();
  }

  @override
  Future<void> addIceCandidate(IceCandidate candidate) async {
    if (!_remoteSet) {
      throw StateError('candidate before the remote description');
    }
    remoteCandidates.add(candidate);
    if (candidate.candidate.endsWith('gen$_gen')) _gotCandidate = true;
    _maybeConnect();
  }

  @override
  Future<void> setMicEnabled(bool enabled) async => micEnabled = enabled;

  @override
  Future<void> setCameraEnabled(bool enabled) async => cameraEnabled = enabled;

  @override
  Future<void> switchCamera() async => cameraSwitches++;

  @override
  Future<void> end() async {
    if (ended) return;
    ended = true;
    _setState(CallConnectionState.closed);
    await monitor.dispose();
    await _events.close();
  }

  /// The network dropped: `disconnected` until an ICE restart (unless [holdConnection]).
  void simulateDisconnect() {
    monitor.connection(connected: false);
    _setState(CallConnectionState.disconnected);
  }

  /// One scripted `getStats()` window.
  void injectStats(StatsSample s) => monitor.add(s);

  void _newGeneration() {
    _gen++;
    _gotCandidate = false;
    _setState(CallConnectionState.connecting);
  }

  void _maybeConnect() {
    if (ended || holdConnection) return;
    if (!_localSet || !_remoteSet || !_gotCandidate) return;
    if (state == CallConnectionState.connected) return;
    final t = turn;
    if (t != null && !t.accepts(servers)) {
      _setState(CallConnectionState.failed);
      return;
    }
    monitor.connection(connected: true);
    _setState(CallConnectionState.connected);
    for (final track in _offeredTracks) {
      if (remoteTracks.add(track)) _emit(RemoteTrackAdded(track));
    }
  }

  void _sendCandidate() => _emit(
        LocalIceCandidate(
          IceCandidate(
            candidate:
                'candidate:$name 1 udp 2122260223 127.0.0.1 9 typ host gen$_gen',
            sdpMid: '0',
            sdpMLineIndex: 0,
          ),
        ),
      );

  String _sdp() => 'fake;gen=$_gen;tracks=${localTracks.join(',')}';

  static int _parseGen(String sdp) =>
      int.parse(RegExp(r'gen=(\d+)').firstMatch(sdp)!.group(1)!);

  static List<String> _parseTracks(String sdp) {
    final m = RegExp(r'tracks=([a-z,]*)').firstMatch(sdp);
    final v = m?.group(1) ?? '';
    return v.isEmpty ? const [] : v.split(',');
  }

  void _requireStarted() {
    if (!started) throw StateError('not started');
  }

  void _setState(CallConnectionState s) {
    if (state == s) return;
    state = s;
    _emit(ConnectionStateChanged(s));
  }

  void _emit(CallEngineEvent e) {
    if (_events.isClosed) return;
    scheduleMicrotask(() {
      if (!_events.isClosed) _events.add(e);
    });
  }
}

/// The server side of call signalling (T-COMM-17) for tests: routes `call.*` frames between
/// clients of [server]. [users] maps access tokens to user ids (from the `auth` frame).
class FakeCallRelay {
  FakeCallRelay(this.server, {required this.users}) {
    server.onClientFrame = _onFrame;
  }

  final FakeRealtimeServer server;
  final Map<String, String> users;

  /// Callees already in a call: `call.invite` to them returns `call.rejected reason=busy`.
  final Set<String> busy = {};

  final _sockets = <String, FakeServerSocket>{};
  final _calls = <String, ({String initiator, Set<String> members})>{};

  void _onFrame(FakeServerSocket from, Map<String, dynamic> f) {
    final t = f['t'];
    if (t == 'auth' || t == 'auth.refresh') {
      final user = users[f['token']];
      if (user != null) _sockets[user] = from;
      return;
    }
    if (t is! String || !t.startsWith('call.')) return;
    final sender = [
      for (final e in _sockets.entries)
        if (e.value == from) e.key,
    ].firstOrNull;
    if (sender == null) return;
    final callId = f['callId'] as String;
    switch (t) {
      case 'call.invite':
        final to = (f['to'] as List).cast<String>();
        final busyOne = to.where(busy.contains).firstOrNull;
        if (busyOne != null) {
          _to(sender, {
            't': 'call.rejected',
            'callId': callId,
            'to': busyOne,
            'reason': 'busy',
          });
          return;
        }
        _calls[callId] = (initiator: sender, members: {sender, ...to});
        for (final u in to) {
          _to(u, {
            't': 'call.invite',
            'callId': callId,
            'from': sender,
            'mode': f['mode'],
          });
        }
      case 'call.accept':
        final c = _calls[callId];
        if (c == null) return;
        _to(
          c.initiator,
          {'t': 'call.accepted', 'callId': callId, 'by': sender},
        );
      case 'call.reject':
        final c = _calls[callId];
        if (c == null) return;
        _to(c.initiator, {
          't': 'call.rejected',
          'callId': callId,
          'by': sender,
          'reason': 'declined',
        });
      case 'call.offer':
      case 'call.answer':
      case 'call.ice':
        final out = Map<String, Object?>.from(f)
          ..remove('id')
          ..remove('to')
          ..['from'] = sender;
        _to(f['to'] as String, out);
      case 'call.end':
        final c = _calls[callId];
        if (c == null) return;
        for (final u in c.members) {
          if (u == sender) continue;
          _to(u, {
            't': 'call.end',
            'callId': callId,
            'from': sender,
            if (f['reason'] != null) 'reason': f['reason'],
          });
        }
    }
  }

  void _to(String user, Map<String, Object?> frame) {
    final s = _sockets[user];
    s?.serverSend(frame);
  }
}
