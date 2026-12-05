/// Media side of a call (T-MOB-68, SRS §8.4, §8.5): one [CallEngine] is one peer connection to
/// one other family member. [WebRtcCallEngine] is the real one (`flutter_webrtc`); tests use
/// `FakeCallEngine` from `test/helpers/fake_call_engine.dart`.
library;

import 'dart:async';

import 'package:flutter_webrtc/flutter_webrtc.dart';

import '../../domain/models/api/comms.dart' show IceServer;
import 'quality_monitor.dart';

export '../../domain/models/api/comms.dart' show IceServer;
export 'quality_monitor.dart' show CallQuality, CallMode, QualityLevel;

/// An SDP offer or answer as it travels in `call.offer` / `call.answer`.
class SessionDescription {
  const SessionDescription({required this.type, required this.sdp});

  /// `offer` | `answer`.
  final String type;
  final String sdp;

  @override
  bool operator ==(Object other) =>
      other is SessionDescription && other.type == type && other.sdp == sdp;

  @override
  int get hashCode => Object.hash(type, sdp);
}

/// One trickled ICE candidate (`call.ice`).
class IceCandidate {
  const IceCandidate({
    required this.candidate,
    this.sdpMid,
    this.sdpMLineIndex,
  });

  final String candidate;
  final String? sdpMid;
  final int? sdpMLineIndex;

  Map<String, Object?> toJson() => {
        'candidate': candidate,
        if (sdpMid != null) 'sdpMid': sdpMid,
        if (sdpMLineIndex != null) 'sdpMLineIndex': sdpMLineIndex,
      };

  /// Null when [j] is not a candidate object.
  static IceCandidate? fromJson(Object? j) {
    if (j is! Map) return null;
    final c = j['candidate'];
    if (c is! String) return null;
    final mid = j['sdpMid'];
    final idx = j['sdpMLineIndex'];
    return IceCandidate(
      candidate: c,
      sdpMid: mid is String ? mid : null,
      sdpMLineIndex: idx is int ? idx : null,
    );
  }

  @override
  bool operator ==(Object other) =>
      other is IceCandidate &&
      other.candidate == candidate &&
      other.sdpMid == sdpMid &&
      other.sdpMLineIndex == sdpMLineIndex;

  @override
  int get hashCode => Object.hash(candidate, sdpMid, sdpMLineIndex);
}

/// Peer connection state, as `RTCPeerConnectionState`.
enum CallConnectionState { connecting, connected, disconnected, failed, closed }

/// Something the engine reports to the call session.
sealed class CallEngineEvent {
  const CallEngineEvent();
}

/// A local ICE candidate to trickle to the other side.
final class LocalIceCandidate extends CallEngineEvent {
  const LocalIceCandidate(this.candidate);
  final IceCandidate candidate;
}

/// The peer connection changed state.
final class ConnectionStateChanged extends CallEngineEvent {
  const ConnectionStateChanged(this.state);
  final CallConnectionState state;
}

/// Media from the other side arrived: [kind] is `audio` or `video`.
final class RemoteTrackAdded extends CallEngineEvent {
  const RemoteTrackAdded(this.kind);
  final String kind;
}

/// One peer connection with its local media.
abstract class CallEngine {
  Stream<CallEngineEvent> get events;

  /// Opens the peer connection with [servers] (from `IceProvider`, never empty) and captures
  /// local media: microphone always, camera when [video] (640×360 at 15 fps).
  Future<void> start({required bool video, required List<IceServer> servers});

  /// Caller side. [iceRestart] renegotiates the transport after a disconnect.
  Future<SessionDescription> createOffer({bool iceRestart = false});

  /// Callee side: applies [offer] and returns the answer.
  Future<SessionDescription> createAnswer(SessionDescription offer);

  Future<void> setRemoteAnswer(SessionDescription answer);

  Future<void> addIceCandidate(IceCandidate candidate);

  Future<void> setMicEnabled(bool enabled);

  Future<void> setCameraEnabled(bool enabled);

  Future<void> switchCamera();

  /// Stops media and closes the connection. Safe to call twice.
  Future<void> end();

  /// Connection quality and the current media mode (FR-VIDEO-05, FR-VIDEO-06).
  Stream<CallQuality> get quality;

  RTCVideoRenderer get local;
  RTCVideoRenderer get remote;
}

/// The real engine on `flutter_webrtc`. Needs a device; covered by
/// `integration_test/call_loopback_test.dart`.
class WebRtcCallEngine implements CallEngine {
  WebRtcCallEngine({this.statsEvery = const Duration(seconds: 2)});

  /// How often `getStats()` is sampled (SRS §8.5: 2 s).
  final Duration statsEvery;

  final _events = StreamController<CallEngineEvent>.broadcast();
  final _local = RTCVideoRenderer();
  final _remote = RTCVideoRenderer();
  final _sampler = StatsSampler();
  late final _monitor = QualityMonitor(onMode: _applyMode);

  RTCPeerConnection? _pc;
  MediaStream? _stream;
  Timer? _statsTimer;
  bool _video = false;
  bool _cameraWanted = true;
  bool _ended = false;
  CallConnectionState _state = CallConnectionState.connecting;

  @override
  Stream<CallEngineEvent> get events => _events.stream;

  @override
  Stream<CallQuality> get quality => _monitor.quality;

  @override
  RTCVideoRenderer get local => _local;

  @override
  RTCVideoRenderer get remote => _remote;

  @override
  Future<void> start({
    required bool video,
    required List<IceServer> servers,
  }) async {
    if (servers.isEmpty) throw ArgumentError('no ICE servers');
    _video = video;
    _monitor.setVideo(video);
    await _local.initialize();
    await _remote.initialize();
    final pc = await createPeerConnection({
      'iceServers': [
        for (final s in servers)
          {
            'urls': s.urls,
            if (s.username != null) 'username': s.username,
            if (s.credential != null) 'credential': s.credential,
          },
      ],
      'sdpSemantics': 'unified-plan',
      'iceTransportPolicy': 'all',
    });
    _pc = pc;
    pc.onIceCandidate = (c) {
      final cand = c.candidate;
      if (cand == null || cand.isEmpty) return;
      _emit(
        LocalIceCandidate(
          IceCandidate(
            candidate: cand,
            sdpMid: c.sdpMid,
            sdpMLineIndex: c.sdpMLineIndex,
          ),
        ),
      );
    };
    pc.onConnectionState = (s) {
      final mapped = switch (s) {
        RTCPeerConnectionState.RTCPeerConnectionStateConnected =>
          CallConnectionState.connected,
        RTCPeerConnectionState.RTCPeerConnectionStateDisconnected =>
          CallConnectionState.disconnected,
        RTCPeerConnectionState.RTCPeerConnectionStateFailed =>
          CallConnectionState.failed,
        RTCPeerConnectionState.RTCPeerConnectionStateClosed =>
          CallConnectionState.closed,
        _ => CallConnectionState.connecting,
      };
      _state = mapped;
      _monitor.connection(connected: mapped == CallConnectionState.connected);
      _emit(ConnectionStateChanged(mapped));
    };
    pc.onTrack = (e) {
      if (e.streams.isNotEmpty) _remote.srcObject = e.streams.first;
      _emit(RemoteTrackAdded(e.track.kind ?? 'audio'));
    };

    final stream = await navigator.mediaDevices.getUserMedia({
      'audio': true,
      'video': video
          ? {
              'facingMode': 'user',
              'width': {'ideal': 640},
              'height': {'ideal': 360},
              'frameRate': {'ideal': 15, 'max': 15},
            }
          : false,
    });
    _stream = stream;
    _local.srcObject = stream;
    for (final t in stream.getTracks()) {
      await pc.addTrack(t, stream);
    }
    if (!video) {
      // Audio-only on this side (camera denied or off): still receive the other side's video.
      await pc.addTransceiver(
        kind: RTCRtpMediaType.RTCRtpMediaTypeVideo,
        init: RTCRtpTransceiverInit(direction: TransceiverDirection.RecvOnly),
      );
    }
    await _applyMode(_monitor.mode);
    _statsTimer = Timer.periodic(statsEvery, (_) => _sample());
  }

  Future<void> _sample() async {
    final pc = _pc;
    if (pc == null || _ended) return;
    try {
      final reports = await pc.getStats();
      final s = _sampler.add(reports);
      if (s != null) _monitor.add(s);
    } catch (_) {
      // A failed sample is skipped; the next one runs in 2 s.
    }
  }

  /// Applies [mode] to the video sender: 360p/15 fps at 400 kbps, 240p at 250 kbps, or the
  /// camera track disabled for audio-only.
  Future<void> _applyMode(CallMode mode) async {
    final pc = _pc;
    if (pc == null || !_video) return;
    final track = _videoTrack;
    if (track != null) {
      track.enabled = _cameraWanted && mode != CallMode.audioOnly;
    }
    if (mode == CallMode.audioOnly) return;
    for (final sender in await pc.getSenders()) {
      if (sender.track?.kind != 'video') continue;
      final params = sender.parameters;
      final encodings = params.encodings;
      if (encodings == null || encodings.isEmpty) {
        params.encodings = [RTCRtpEncoding()];
      }
      final e = params.encodings!.first;
      e.maxBitrate = mode == CallMode.video360 ? 400000 : 250000;
      e.maxFramerate = 15;
      e.scaleResolutionDownBy = mode == CallMode.video360 ? 1.0 : 1.5;
      await sender.setParameters(params);
    }
  }

  MediaStreamTrack? get _videoTrack {
    final tracks = _stream?.getVideoTracks() ?? const [];
    return tracks.isEmpty ? null : tracks.first;
  }

  RTCPeerConnection get _peer {
    final pc = _pc;
    if (pc == null) throw StateError('CallEngine not started');
    return pc;
  }

  @override
  Future<SessionDescription> createOffer({bool iceRestart = false}) async {
    final pc = _peer;
    final offer = await pc.createOffer({if (iceRestart) 'iceRestart': true});
    await pc.setLocalDescription(offer);
    return SessionDescription(type: 'offer', sdp: offer.sdp ?? '');
  }

  @override
  Future<SessionDescription> createAnswer(SessionDescription offer) async {
    final pc = _peer;
    await pc.setRemoteDescription(RTCSessionDescription(offer.sdp, 'offer'));
    final answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    return SessionDescription(type: 'answer', sdp: answer.sdp ?? '');
  }

  @override
  Future<void> setRemoteAnswer(SessionDescription answer) =>
      _peer.setRemoteDescription(RTCSessionDescription(answer.sdp, 'answer'));

  @override
  Future<void> addIceCandidate(IceCandidate c) => _peer.addCandidate(
        RTCIceCandidate(c.candidate, c.sdpMid, c.sdpMLineIndex),
      );

  @override
  Future<void> setMicEnabled(bool enabled) async {
    for (final t in _stream?.getAudioTracks() ?? const <MediaStreamTrack>[]) {
      t.enabled = enabled;
    }
  }

  @override
  Future<void> setCameraEnabled(bool enabled) async {
    _cameraWanted = enabled;
    final t = _videoTrack;
    if (t != null) t.enabled = enabled && _monitor.mode != CallMode.audioOnly;
  }

  @override
  Future<void> switchCamera() async {
    final t = _videoTrack;
    if (t != null) await Helper.switchCamera(t);
  }

  @override
  Future<void> end() async {
    if (_ended) return;
    _ended = true;
    _statsTimer?.cancel();
    final stream = _stream;
    _stream = null;
    if (stream != null) {
      for (final t in stream.getTracks()) {
        await t.stop();
      }
      await stream.dispose();
    }
    final pc = _pc;
    _pc = null;
    if (pc != null) await pc.close();
    if (_state != CallConnectionState.closed) {
      _state = CallConnectionState.closed;
      _emit(const ConnectionStateChanged(CallConnectionState.closed));
    }
    _local.srcObject = null;
    _remote.srcObject = null;
    await _local.dispose();
    await _remote.dispose();
    await _monitor.dispose();
    await _events.close();
  }

  void _emit(CallEngineEvent e) {
    if (!_events.isClosed) _events.add(e);
  }
}
