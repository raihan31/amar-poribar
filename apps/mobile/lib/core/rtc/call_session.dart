/// One call from ring to hang-up (FR-VIDEO-01, -03, -08, -09; SRS §8.4).
///
/// Caller: permissions → ICE credentials (fail closed) → local media → `call.invite` → on
/// `call.accepted` create the offer → `call.offer` → `call.answer` → trickle ICE both ways.
/// Callee: `call.invite` rings → accept: permissions → ICE → media → `call.accept` → wait for
/// the offer → answer.
///
/// A connection that stays `disconnected` for 8 s (or goes `failed`) gets one ICE restart; if it
/// does not recover within another 8 s the call ends as `failed`.
///
/// Mesh by design: one [CallEngine] per other participant (up to [CallSession.maxParticipants]
/// people in all); the P2 UI only starts 1:1 calls.
library;

import 'dart:async';

import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';

import '../../data/realtime/realtime_client.dart' show RealtimeError;
import '../permissions/permission_gate.dart';
import 'call_engine.dart';
import 'ice_provider.dart';
import 'signaling.dart';

/// Where the call is.
enum CallPhase {
  idle,
  outgoing,
  incoming,
  connecting,
  connected,
  reconnecting,
  ended
}

/// Why the call ended.
enum CallEndReason {
  /// This user hung up.
  hangup,

  /// The other side hung up.
  remoteHangup,

  /// The callee declined.
  declined,

  /// The callee is already in a call: "ব্যস্ত আছেন", offer a buzz (FR-VIDEO-08).
  busy,

  /// The ring stopped (`call.cancel`: caller hung up, 45 s timeout, answered elsewhere).
  cancelled,

  /// Media never connected or was lost (ICE failure after one restart).
  failed,

  /// No TURN credentials: no call without them (fail closed).
  iceUnavailable,

  /// No microphone permission.
  permissionDenied,
}

@immutable
class CallSessionState {
  const CallSessionState({
    this.phase = CallPhase.idle,
    this.callId,
    this.video = false,
    this.endReason,
    this.peers = const {},
  });

  final CallPhase phase;
  final String? callId;

  /// This side sends video (false when the camera permission was denied: audio-only).
  final bool video;
  final CallEndReason? endReason;

  /// Other participants and how far each one is.
  final Map<String, CallPhase> peers;

  CallSessionState copyWith({
    CallPhase? phase,
    String? callId,
    bool? video,
    CallEndReason? endReason,
    Map<String, CallPhase>? peers,
  }) =>
      CallSessionState(
        phase: phase ?? this.phase,
        callId: callId ?? this.callId,
        video: video ?? this.video,
        endReason: endReason ?? this.endReason,
        peers: peers ?? this.peers,
      );
}

/// Call lifecycle frames (`call.invite`, `call.accept`, `call.reject`, `call.end`); a busy
/// callee comes back as `call.rejected reason=busy` or `err busy`.
abstract interface class CallRepository {
  Future<void> invite({
    required String callId,
    required String familyId,
    required List<String> to,
    required bool video,
  });
  Future<void> accept(String callId);
  Future<void> reject(String callId);

  /// [reason]: `hangup` | `failed`.
  Future<void> end(String callId, {String reason = 'hangup'});
}

/// [CallRepository] over the realtime socket (the only transport until a REST fallback exists).
class RealtimeCallRepository implements CallRepository {
  const RealtimeCallRepository(this._sig);
  final Signaling _sig;

  @override
  Future<void> invite({
    required String callId,
    required String familyId,
    required List<String> to,
    required bool video,
  }) =>
      _sig.invite(callId: callId, familyId: familyId, to: to, video: video);

  @override
  Future<void> accept(String callId) => _sig.accept(callId);

  @override
  Future<void> reject(String callId) => _sig.reject(callId);

  @override
  Future<void> end(String callId, {String reason = 'hangup'}) =>
      _sig.end(callId, reason: reason);
}

/// Which devices this call may use. [wantVideo] false asks for the microphone only.
typedef MediaAccess = Future<({bool mic, bool camera})> Function({
  required bool wantVideo,
});

/// [MediaAccess] through the permission gate (T-MOB-72): Bangla explainer first; a denied
/// camera keeps the call going audio-only (FR-VIDEO-09).
MediaAccess mediaAccessFromGate(
  PermissionGate gate,
  BuildContext Function() context,
) =>
    ({required bool wantVideo}) async {
      final mic = await gate.ensure(PermissionKind.microphone, context());
      if (!mic.isGranted) return (mic: false, camera: false);
      if (!wantVideo) return (mic: true, camera: false);
      final cam = await gate.ensure(PermissionKind.camera, context());
      return (mic: true, camera: cam.isGranted);
    };

class CallSession {
  CallSession({
    required this.selfId,
    required Signaling signaling,
    CallRepository? repository,
    required IceProvider ice,
    required CallEngine Function() engineFactory,
    required MediaAccess media,
    String Function()? newCallId,
    this.reconnectGrace = const Duration(seconds: 8),
  })  : _sig = signaling,
        _repo = repository ?? RealtimeCallRepository(signaling),
        _ice = ice,
        _engineFactory = engineFactory,
        _media = media,
        _newCallId = newCallId ?? (() => const Uuid().v4());

  /// People in one call, this user included (SRS §8.4 mesh).
  static const maxParticipants = 4;

  final String selfId;

  /// How long a `disconnected` connection may last before the ICE restart, and again before
  /// the call fails.
  final Duration reconnectGrace;

  final Signaling _sig;
  final CallRepository _repo;
  final IceProvider _ice;
  final CallEngine Function() _engineFactory;
  final MediaAccess _media;
  final String Function() _newCallId;

  final _stateCtl = StreamController<CallSessionState>.broadcast();
  var _state = const CallSessionState();
  StreamSubscription<CallSignal>? _signals;
  final _engines = <String, CallEngine>{};
  final _engineSubs = <String, StreamSubscription<CallEngineEvent>>{};
  final _links = <String, PeerLink>{};
  final _graceTimers = <String, Timer>{};
  final _restarted = <String>{};
  bool _offerer = false;
  CallInvite? _invite;

  CallSessionState get state => _state;
  Stream<CallSessionState> get states => _stateCtl.stream;

  /// One engine per other participant.
  Map<String, CallEngine> get engines => Map.unmodifiable(_engines);

  /// Quality of the (first) peer connection; the 1:1 call screen shows this.
  Stream<CallQuality> get quality =>
      _engines.isEmpty ? const Stream.empty() : _engines.values.first.quality;

  bool get _over => _state.phase == CallPhase.ended;

  // --- caller --------------------------------------------------------------------------------

  /// Calls [to] (at most [maxParticipants] - 1 people). Returns when the invite is out (or the
  /// call already ended: see [state]).
  Future<void> start({
    required String familyId,
    required List<String> to,
    required bool video,
  }) async {
    if (_state.phase != CallPhase.idle) throw StateError('call already used');
    if (to.isEmpty || to.length > maxParticipants - 1 || to.contains(selfId)) {
      throw ArgumentError.value(to, 'to');
    }
    final callId = _newCallId();
    _offerer = true;
    _set(
      _state.copyWith(
        phase: CallPhase.outgoing,
        callId: callId,
        peers: {for (final p in to) p: CallPhase.outgoing},
      ),
    );
    _listen(callId);

    final access = await _media(wantVideo: video);
    if (_over) return;
    if (!access.mic) {
      return _finish(CallEndReason.permissionDenied, notify: false);
    }
    final withVideo = video && access.camera;
    _set(_state.copyWith(video: withVideo));

    final List<IceServer> servers;
    try {
      servers = await _ice.servers();
    } on IceUnavailable {
      return _finish(CallEndReason.iceUnavailable, notify: false);
    }
    if (_over) return;

    for (final peer in to) {
      await _startEngine(peer, video: withVideo, servers: servers);
      if (_over) return;
    }
    try {
      await _repo.invite(
        callId: callId,
        familyId: familyId,
        to: to,
        video: withVideo,
      );
    } on RealtimeError catch (e) {
      return _finish(
        e.code == 'busy' ? CallEndReason.busy : CallEndReason.failed,
        notify: false,
      );
    } catch (_) {
      return _finish(CallEndReason.failed, notify: false);
    }
  }

  // --- callee --------------------------------------------------------------------------------

  /// An incoming `call.invite`: the phone rings until [accept], [reject] or `call.cancel`.
  void ring(CallInvite invite) {
    if (_state.phase != CallPhase.idle) throw StateError('call already used');
    _invite = invite;
    _offerer = false;
    _set(
      _state.copyWith(
        phase: CallPhase.incoming,
        callId: invite.callId,
        video: invite.video,
        peers: {invite.from: CallPhase.incoming},
      ),
    );
    _listen(invite.callId);
  }

  Future<void> accept() async {
    final invite = _invite;
    if (invite == null || _state.phase != CallPhase.incoming) return;
    _set(_state.copyWith(phase: CallPhase.connecting));
    final access = await _media(wantVideo: invite.video);
    if (_over) return;
    if (!access.mic) {
      unawaited(_repo.reject(invite.callId).catchError((Object _) {}));
      return _finish(CallEndReason.permissionDenied, notify: false);
    }
    final withVideo = invite.video && access.camera;
    _set(_state.copyWith(video: withVideo));
    final List<IceServer> servers;
    try {
      servers = await _ice.servers();
    } on IceUnavailable {
      unawaited(_repo.reject(invite.callId).catchError((Object _) {}));
      return _finish(CallEndReason.iceUnavailable, notify: false);
    }
    if (_over) return;
    await _startEngine(invite.from, video: withVideo, servers: servers);
    if (_over) return;
    _link(invite.from);
    _setPeer(invite.from, CallPhase.connecting);
    try {
      await _repo.accept(invite.callId);
    } catch (_) {
      return _finish(CallEndReason.failed, notify: false);
    }
  }

  Future<void> reject() async {
    final invite = _invite;
    if (invite == null || _state.phase != CallPhase.incoming) return;
    unawaited(_repo.reject(invite.callId).catchError((Object _) {}));
    await _finish(CallEndReason.declined, notify: false);
  }

  // --- both ----------------------------------------------------------------------------------

  /// The ring ran out on this phone (45 s, FR-VIDEO-01): the call ends as missed locally without
  /// answering; the server logs it as missed and sends `call.cancel` to the caller (AC-33).
  Future<void> ringTimeout() async {
    if (_state.phase != CallPhase.incoming) return;
    await _finish(CallEndReason.cancelled, notify: false);
  }

  Future<void> hangUp() async {
    if (_over || _state.phase == CallPhase.idle) return;
    if (_state.phase == CallPhase.incoming) return reject();
    await _finish(CallEndReason.hangup);
  }

  Future<void> setMicEnabled(bool on) async {
    for (final e in _engines.values) {
      await e.setMicEnabled(on);
    }
  }

  Future<void> setCameraEnabled(bool on) async {
    for (final e in _engines.values) {
      await e.setCameraEnabled(on);
    }
  }

  Future<void> switchCamera() async {
    for (final e in _engines.values) {
      await e.switchCamera();
    }
  }

  Future<void> dispose() async {
    if (!_over && _state.phase != CallPhase.idle) {
      await _finish(CallEndReason.hangup);
    }
    await _signals?.cancel();
    await _stateCtl.close();
  }

  // --- internals -----------------------------------------------------------------------------

  void _listen(String callId) {
    _signals = _sig.signals.where((s) => s.callId == callId).listen(_onSignal);
  }

  void _onSignal(CallSignal s) {
    if (_over) return;
    switch (s) {
      case CallAccepted(:final by):
        if (!_offerer || !_engines.containsKey(by) || _links.containsKey(by)) {
          return;
        }
        _setPeer(by, CallPhase.connecting);
        _set(_state.copyWith(phase: _phaseFromPeers()));
        final link = _link(by);
        unawaited(link.sendOffer().catchError((Object _) => _peerFailed(by)));
      case CallRejected(:final by, :final reason):
        final peer =
            by ?? (_state.peers.length == 1 ? _state.peers.keys.first : null);
        if (peer == null) return;
        final r =
            reason == 'busy' ? CallEndReason.busy : CallEndReason.declined;
        unawaited(_dropPeer(peer, ifLast: r));
      case CallCancel():
        unawaited(_finish(CallEndReason.cancelled, notify: false));
      case CallEnd(:final from):
        // A peer with a link reports its end through the link.
        if (from != null && _links.containsKey(from)) return;
        if (from == null || _state.peers.length == 1) {
          unawaited(_finish(CallEndReason.remoteHangup, notify: false));
        } else {
          unawaited(_dropPeer(from, ifLast: CallEndReason.remoteHangup));
        }
      default:
        break;
    }
  }

  Future<void> _startEngine(
    String peer, {
    required bool video,
    required List<IceServer> servers,
  }) async {
    final engine = _engineFactory();
    _engines[peer] = engine;
    _engineSubs[peer] = engine.events.listen((e) => _onEngine(peer, e));
    try {
      await engine.start(video: video, servers: servers);
    } catch (_) {
      await _finish(
        CallEndReason.failed,
        notify: _offerer && _links.isNotEmpty,
      );
    }
  }

  PeerLink _link(String peer) {
    final link = _sig.attach(
      callId: _state.callId!,
      peerId: peer,
      engine: _engines[peer]!,
      onRemoteEnd: (_) => unawaited(
        _dropPeer(peer, ifLast: CallEndReason.remoteHangup, notify: false),
      ),
      onError: (_) => _peerFailed(peer),
    );
    _links[peer] = link;
    return link;
  }

  void _onEngine(String peer, CallEngineEvent e) {
    if (_over || e is! ConnectionStateChanged) return;
    switch (e.state) {
      case CallConnectionState.connected:
        _graceTimers.remove(peer)?.cancel();
        _setPeer(peer, CallPhase.connected);
      case CallConnectionState.disconnected:
        _setPeer(peer, CallPhase.reconnecting);
        _graceTimers[peer] ??= Timer(reconnectGrace, () => _iceTrouble(peer));
      case CallConnectionState.failed:
        _setPeer(peer, CallPhase.reconnecting);
        _graceTimers.remove(peer)?.cancel();
        _iceTrouble(peer);
      case CallConnectionState.connecting:
      case CallConnectionState.closed:
        break;
    }
    _set(_state.copyWith(phase: _phaseFromPeers()));
  }

  /// Disconnected for [reconnectGrace] or failed: one ICE restart (the offerer sends it, the
  /// answerer waits for it), then the call fails.
  void _iceTrouble(String peer) {
    _graceTimers.remove(peer)?.cancel();
    if (_over) return;
    if (_restarted.contains(peer)) {
      _peerFailed(peer);
      return;
    }
    _restarted.add(peer);
    final link = _links[peer];
    if (_offerer && link != null) {
      unawaited(
        link
            .sendOffer(iceRestart: true)
            .catchError((Object _) => _peerFailed(peer)),
      );
    }
    _graceTimers[peer] = Timer(reconnectGrace, () => _iceTrouble(peer));
  }

  void _peerFailed(String peer) {
    if (_over) return;
    // Credentials may be what TURN refused: fetch fresh ones for the next call.
    _ice.invalidate();
    if (_engines.length <= 1) {
      unawaited(_finish(CallEndReason.failed, wire: 'failed'));
    } else {
      unawaited(_dropPeer(peer, ifLast: CallEndReason.failed));
    }
  }

  /// Removes [peer]; ends the call with [ifLast] when nobody else is left.
  Future<void> _dropPeer(
    String peer, {
    required CallEndReason ifLast,
    bool notify = false,
  }) async {
    if (_over) return;
    final others = {..._state.peers}..remove(peer);
    if (others.isEmpty) {
      return _finish(ifLast, notify: notify);
    }
    _set(_state.copyWith(peers: others));
    await _closePeer(peer);
    _set(_state.copyWith(phase: _phaseFromPeers()));
  }

  Future<void> _closePeer(String peer) async {
    _graceTimers.remove(peer)?.cancel();
    await _links.remove(peer)?.dispose();
    await _engineSubs.remove(peer)?.cancel();
    final engine = _engines.remove(peer);
    if (engine != null) {
      try {
        await engine.end();
      } catch (_) {}
    }
  }

  Future<void> _finish(
    CallEndReason reason, {
    bool notify = true,
    String wire = 'hangup',
  }) async {
    if (_over) return;
    final callId = _state.callId;
    _set(_state.copyWith(phase: CallPhase.ended, endReason: reason));
    if (notify && callId != null) {
      unawaited(_repo.end(callId, reason: wire).catchError((Object _) {}));
    }
    for (final peer in List.of(_engines.keys)) {
      await _closePeer(peer);
    }
    await _signals?.cancel();
    _signals = null;
  }

  CallPhase _phaseFromPeers() {
    if (_over) return CallPhase.ended;
    final phases = _state.peers.values;
    if (phases.contains(CallPhase.connected)) return CallPhase.connected;
    if (phases.contains(CallPhase.reconnecting)) return CallPhase.reconnecting;
    if (phases.contains(CallPhase.connecting)) return CallPhase.connecting;
    return _state.phase;
  }

  void _setPeer(String peer, CallPhase p) {
    if (!_state.peers.containsKey(peer)) return;
    _set(_state.copyWith(peers: {..._state.peers, peer: p}));
  }

  void _set(CallSessionState s) {
    _state = s;
    if (!_stateCtl.isClosed) _stateCtl.add(s);
  }
}

/// Builds the media engine for one peer; tests override it with `FakeCallEngine.new`.
final callEngineFactoryProvider = Provider<CallEngine Function()>(
  (ref) => WebRtcCallEngine.new,
);
