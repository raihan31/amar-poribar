/// Call signalling over the realtime socket (FR-VIDEO-03, SRS §5.4, §8.4; frames of T-COMM-17).
///
/// Client→server: `call.invite {callId, familyId, to:[userId], mode}`, `call.accept {callId}`,
/// `call.reject {callId}`, `call.offer {callId, to, sdp}`, `call.answer {callId, to, sdp}`,
/// `call.ice {callId, to, candidate}`, `call.end {callId, reason?}`.
/// Server→client: `call.invite {callId, from, mode}`, `call.cancel {callId}`,
/// `call.accepted {callId, by}`, `call.rejected {callId, to|by, reason}`, and the relayed
/// `call.offer` / `call.answer` / `call.ice` / `call.end` with `from`.
///
/// SDP and candidates are never logged.
library;

import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../data/realtime/realtime_client.dart';
import '../../data/realtime/realtime_providers.dart'
    show realtimeClientProvider;
import 'call_engine.dart';

/// A decoded `call.*` frame from the server.
sealed class CallSignal {
  const CallSignal(this.callId);
  final String callId;

  /// The sender, when the frame names one (`from` / `by`).
  String? get sender => null;

  /// Null for frames that are not call signals or lack a `callId`.
  static CallSignal? decode(CallSignalEvent e) {
    final p = e.payload;
    final callId = _str(p['callId']);
    if (callId == null) return null;
    final from = _str(p['from']);
    switch (e.type) {
      case 'call.invite':
        if (from == null) return null;
        return CallInvite(
          callId,
          from: from,
          video: _str(p['mode']) != 'audio',
          familyId: _str(p['familyId']),
        );
      case 'call.cancel':
        return CallCancel(callId);
      case 'call.accepted':
        final by = _str(p['by']) ?? from;
        if (by == null) return null;
        return CallAccepted(callId, by: by);
      case 'call.rejected':
        return CallRejected(
          callId,
          by: _str(p['by']) ?? _str(p['to']) ?? from,
          reason: _str(p['reason']) ?? 'declined',
        );
      case 'call.offer':
      case 'call.answer':
        final sdp = _sdp(p['sdp']);
        if (sdp == null) return null;
        final type = e.type == 'call.offer' ? 'offer' : 'answer';
        final desc = SessionDescription(type: type, sdp: sdp);
        return type == 'offer'
            ? CallOffer(callId, from: from, description: desc)
            : CallAnswer(callId, from: from, description: desc);
      case 'call.ice':
        final c = IceCandidate.fromJson(p['candidate']);
        if (c == null) return null;
        return CallIce(callId, from: from, candidate: c);
      case 'call.end':
        return CallEnd(callId, from: from, reason: _str(p['reason']));
    }
    return null;
  }
}

/// Someone is calling this user.
final class CallInvite extends CallSignal {
  const CallInvite(
    super.callId, {
    required this.from,
    required this.video,
    this.familyId,
  });
  final String from;
  final bool video;
  final String? familyId;
  @override
  String get sender => from;
}

/// The ring stopped (caller hung up, timed out, or answered on another device).
final class CallCancel extends CallSignal {
  const CallCancel(super.callId);
}

final class CallAccepted extends CallSignal {
  const CallAccepted(super.callId, {required this.by});
  final String by;
  @override
  String get sender => by;
}

/// [reason] is `declined` or `busy` (FR-VIDEO-08).
final class CallRejected extends CallSignal {
  const CallRejected(super.callId, {this.by, required this.reason});
  final String? by;
  final String reason;
  @override
  String? get sender => by;
}

final class CallOffer extends CallSignal {
  const CallOffer(super.callId, {this.from, required this.description});
  final String? from;
  final SessionDescription description;
  @override
  String? get sender => from;
}

final class CallAnswer extends CallSignal {
  const CallAnswer(super.callId, {this.from, required this.description});
  final String? from;
  final SessionDescription description;
  @override
  String? get sender => from;
}

final class CallIce extends CallSignal {
  const CallIce(super.callId, {this.from, required this.candidate});
  final String? from;
  final IceCandidate candidate;
  @override
  String? get sender => from;
}

final class CallEnd extends CallSignal {
  const CallEnd(super.callId, {this.from, this.reason});
  final String? from;
  final String? reason;
  @override
  String? get sender => from;
}

/// Sends a client frame; `RealtimeClient.send`.
typedef SignalSend = Future<void> Function(ClientFrame frame);

/// Typed `call.*` frames in both directions, and [attach] to drive a [CallEngine] from them.
class Signaling {
  Signaling({required Stream<RealtimeEvent> events, required SignalSend send})
      : _send = send,
        signals = events
            .where((e) => e is CallSignalEvent)
            .map((e) => CallSignal.decode(e as CallSignalEvent))
            .where((s) => s != null)
            .cast<CallSignal>()
            .asBroadcastStream();

  factory Signaling.fromClient(RealtimeClient client) =>
      Signaling(events: client.events, send: client.send);

  final SignalSend _send;

  /// Every `call.*` frame from the server.
  final Stream<CallSignal> signals;

  Future<void> invite({
    required String callId,
    required String familyId,
    required List<String> to,
    required bool video,
  }) =>
      _frame('call.invite', {
        'callId': callId,
        'familyId': familyId,
        'to': to,
        'mode': video ? 'video' : 'audio',
      });

  Future<void> accept(String callId) =>
      _frame('call.accept', {'callId': callId});

  Future<void> reject(String callId) =>
      _frame('call.reject', {'callId': callId});

  /// [reason]: `hangup` or `failed`.
  Future<void> end(String callId, {String reason = 'hangup'}) =>
      _frame('call.end', {'callId': callId, 'reason': reason});

  Future<void> offer(String callId, String to, SessionDescription d) =>
      _frame('call.offer', {'callId': callId, 'to': to, 'sdp': d.sdp});

  Future<void> answer(String callId, String to, SessionDescription d) =>
      _frame('call.answer', {'callId': callId, 'to': to, 'sdp': d.sdp});

  Future<void> ice(String callId, String to, IceCandidate c) =>
      _frame('call.ice', {'callId': callId, 'to': to, 'candidate': c.toJson()});

  Future<void> _frame(String type, Map<String, Object?> payload) =>
      _send(ClientFrame.callSignal(type, payload));

  /// Connects [engine] to the call [callId] with [peerId]:
  /// `call.offer` → `createAnswer` → `call.answer`; `call.answer` → `setRemoteAnswer`;
  /// `call.ice` → `addIceCandidate` (held until the remote description is set); local
  /// candidates → `call.ice`; `call.end` from [peerId] → [onRemoteEnd].
  PeerLink attach({
    required String callId,
    required String peerId,
    required CallEngine engine,
    void Function(String? reason)? onRemoteEnd,
    void Function(Object error)? onError,
  }) =>
      PeerLink._(this, callId, peerId, engine, onRemoteEnd, onError);
}

/// The signalling of one peer connection (one pair in the mesh).
class PeerLink {
  PeerLink._(
    this._sig,
    this.callId,
    this.peerId,
    this.engine,
    this._onRemoteEnd,
    this._onError,
  ) {
    _signals = _sig.signals
        .where(
          (s) => s.callId == callId && (s.sender == null || s.sender == peerId),
        )
        .listen((s) => _queue = _queue.then((_) => _handle(s)));
    _local = engine.events.listen((e) {
      if (e is LocalIceCandidate) {
        unawaited(
          _sig.ice(callId, peerId, e.candidate).catchError((Object _) {
            // A lost candidate is not fatal: others, or the ICE restart, cover it.
          }),
        );
      }
    });
  }

  final Signaling _sig;
  final String callId;
  final String peerId;
  final CallEngine engine;
  final void Function(String? reason)? _onRemoteEnd;
  final void Function(Object error)? _onError;

  late final StreamSubscription<CallSignal> _signals;
  late final StreamSubscription<CallEngineEvent> _local;
  Future<void> _queue = Future.value();
  bool _remoteSet = false;
  bool _closed = false;
  final _pendingIce = <IceCandidate>[];

  /// Caller side: creates and sends the offer ([iceRestart] after a disconnect).
  Future<void> sendOffer({bool iceRestart = false}) async {
    final offer = await engine.createOffer(iceRestart: iceRestart);
    await _sig.offer(callId, peerId, offer);
  }

  Future<void> _handle(CallSignal s) async {
    if (_closed) return;
    try {
      switch (s) {
        case CallOffer(:final description):
          final answer = await engine.createAnswer(description);
          await _remoteReady();
          await _sig.answer(callId, peerId, answer);
        case CallAnswer(:final description):
          await engine.setRemoteAnswer(description);
          await _remoteReady();
        case CallIce(:final candidate):
          if (_remoteSet) {
            await engine.addIceCandidate(candidate);
          } else {
            _pendingIce.add(candidate);
          }
        case CallEnd(:final reason):
          _onRemoteEnd?.call(reason);
        default:
          break;
      }
    } catch (e) {
      if (!_closed) _onError?.call(e);
    }
  }

  Future<void> _remoteReady() async {
    _remoteSet = true;
    final held = List.of(_pendingIce);
    _pendingIce.clear();
    for (final c in held) {
      await engine.addIceCandidate(c);
    }
  }

  /// Stops listening; does not end the engine.
  Future<void> dispose() async {
    _closed = true;
    await _signals.cancel();
    await _local.cancel();
  }
}

String? _str(Object? v) => v is String && v.isNotEmpty ? v : null;

/// `sdp` as a string, or `{type, sdp}` from clients that send the whole description.
String? _sdp(Object? v) {
  if (v is String && v.isNotEmpty) return v;
  if (v is Map && v['sdp'] is String) return v['sdp'] as String;
  return null;
}

final signalingProvider = Provider<Signaling>(
  (ref) => Signaling.fromClient(ref.watch(realtimeClientProvider)),
);
