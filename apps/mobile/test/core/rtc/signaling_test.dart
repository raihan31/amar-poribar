import 'dart:async';

import 'package:amar_poribar/core/rtc/call_engine.dart';
import 'package:amar_poribar/core/rtc/signaling.dart';
import 'package:amar_poribar/data/realtime/realtime_client.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/fake_call_engine.dart';

Future<void> settle() async {
  for (var i = 0; i < 20; i++) {
    await Future<void>.delayed(Duration.zero);
  }
}

class _Harness {
  _Harness() {
    sig = Signaling(
      events: events.stream,
      send: (f) async => sent.add(f.toJson()),
    );
  }
  final events = StreamController<RealtimeEvent>.broadcast();
  final sent = <Map<String, Object?>>[];
  late final Signaling sig;

  void server(Map<String, dynamic> frame) =>
      events.add(RealtimeEvent.parse(frame)!);

  List<Map<String, Object?>> sentOfType(String t) => [
        for (final f in sent)
          if (f['t'] == t) f,
      ];
}

Future<FakeCallEngine> startedEngine() async {
  final e = FakeCallEngine(name: 'me');
  await e.start(video: true, servers: FakeTurnServer().issue('me').iceServers);
  return e;
}

void main() {
  group('decode', () {
    CallSignal? d(Map<String, dynamic> f) =>
        CallSignal.decode(RealtimeEvent.parse(f)! as CallSignalEvent);

    test('every server frame type', () {
      expect(
        d({'t': 'call.invite', 'callId': 'c', 'from': 'u2', 'mode': 'audio'}),
        isA<CallInvite>()
            .having((s) => s.video, 'video', false)
            .having((s) => s.from, 'from', 'u2'),
      );
      expect(d({'t': 'call.cancel', 'callId': 'c'}), isA<CallCancel>());
      expect(
        d({'t': 'call.accepted', 'callId': 'c', 'by': 'u2'}),
        isA<CallAccepted>().having((s) => s.by, 'by', 'u2'),
      );
      expect(
        d({'t': 'call.rejected', 'callId': 'c', 'to': 'u2', 'reason': 'busy'}),
        isA<CallRejected>()
            .having((s) => s.reason, 'reason', 'busy')
            .having((s) => s.by, 'by', 'u2'),
      );
      expect(
        d({'t': 'call.offer', 'callId': 'c', 'from': 'u2', 'sdp': 'v=0'}),
        isA<CallOffer>().having(
          (s) => s.description,
          'description',
          const SessionDescription(type: 'offer', sdp: 'v=0'),
        ),
      );
      expect(
        d({
          't': 'call.answer',
          'callId': 'c',
          'sdp': {'type': 'answer', 'sdp': 'v=1'},
        }),
        isA<CallAnswer>().having((s) => s.description.sdp, 'sdp', 'v=1'),
      );
      expect(
        d({
          't': 'call.ice',
          'callId': 'c',
          'from': 'u2',
          'candidate': {
            'candidate': 'candidate:1',
            'sdpMid': '0',
            'sdpMLineIndex': 0,
          },
        }),
        isA<CallIce>().having(
          (s) => s.candidate,
          'candidate',
          const IceCandidate(
            candidate: 'candidate:1',
            sdpMid: '0',
            sdpMLineIndex: 0,
          ),
        ),
      );
      expect(
        d({'t': 'call.end', 'callId': 'c', 'from': 'u2', 'reason': 'failed'}),
        isA<CallEnd>().having((s) => s.reason, 'reason', 'failed'),
      );
    });

    test('malformed frames are dropped', () {
      expect(d({'t': 'call.offer', 'from': 'u2', 'sdp': 'x'}), isNull);
      expect(d({'t': 'call.offer', 'callId': 'c'}), isNull);
      expect(d({'t': 'call.ice', 'callId': 'c', 'candidate': 'x'}), isNull);
      expect(d({'t': 'call.invite', 'callId': 'c'}), isNull);
    });
  });

  group('frames sent', () {
    test('lifecycle frames match the T-COMM-17 contract', () async {
      final h = _Harness();
      await h.sig.invite(callId: 'c', familyId: 'f', to: ['u2'], video: true);
      await h.sig.accept('c');
      await h.sig.reject('c');
      await h.sig.end('c', reason: 'failed');
      expect(h.sent, [
        {
          't': 'call.invite',
          'callId': 'c',
          'familyId': 'f',
          'to': ['u2'],
          'mode': 'video',
        },
        {'t': 'call.accept', 'callId': 'c'},
        {'t': 'call.reject', 'callId': 'c'},
        {'t': 'call.end', 'callId': 'c', 'reason': 'failed'},
      ]);
    });

    test('through RealtimeClient.send as ClientFrame.callSignal', () {
      expect(
        ClientFrame.callSignal('call.accept', {'callId': 'c'}).toJson(),
        {'t': 'call.accept', 'callId': 'c'},
      );
      expect(
        () => ClientFrame.callSignal('call.accepted', const {}),
        throwsArgumentError,
      );
    });
  });

  group('PeerLink', () {
    test('caller: offer out, answer in, trickle ICE both ways', () async {
      final h = _Harness();
      final engine = await startedEngine();
      final link = h.sig.attach(callId: 'c', peerId: 'u2', engine: engine);

      await link.sendOffer();
      await settle();
      final offer = h.sentOfType('call.offer').single;
      expect(offer['to'], 'u2');
      expect(offer['sdp'], startsWith('fake;'));
      expect(
        h.sentOfType('call.ice').single['candidate'],
        isA<Map<String, Object?>>(),
      );

      // A candidate before the answer is held until the remote description is set.
      h.server({
        't': 'call.ice',
        'callId': 'c',
        'from': 'u2',
        'candidate': {
          'candidate': 'candidate:x gen0',
          'sdpMid': '0',
          'sdpMLineIndex': 0,
        },
      });
      await settle();
      expect(engine.remoteCandidates, isEmpty);

      h.server({
        't': 'call.answer',
        'callId': 'c',
        'from': 'u2',
        'sdp': 'fake;gen=0;tracks=audio,video',
      });
      await settle();
      expect(engine.remoteCandidates, hasLength(1));
      expect(engine.state, CallConnectionState.connected);
      expect(engine.remoteTracks, {'audio', 'video'});
      await link.dispose();
    });

    test('callee: offer in → answer out', () async {
      final h = _Harness();
      final engine = await startedEngine();
      h.sig.attach(callId: 'c', peerId: 'u1', engine: engine);
      h.server({
        't': 'call.offer',
        'callId': 'c',
        'from': 'u1',
        'sdp': 'fake;gen=0;tracks=audio',
      });
      await settle();
      final answer = h.sentOfType('call.answer').single;
      expect(answer, containsPair('to', 'u1'));
      expect(answer['sdp'], contains('tracks=audio,video'));
    });

    test('ignores other calls and other peers', () async {
      final h = _Harness();
      final engine = await startedEngine();
      h.sig.attach(callId: 'c', peerId: 'u1', engine: engine);
      h.server({
        't': 'call.offer',
        'callId': 'other',
        'from': 'u1',
        'sdp': 'fake;gen=0;tracks=audio',
      });
      h.server({
        't': 'call.offer',
        'callId': 'c',
        'from': 'u3',
        'sdp': 'fake;gen=0;tracks=audio',
      });
      await settle();
      expect(h.sentOfType('call.answer'), isEmpty);
    });

    test('call.end from the peer is reported', () async {
      final h = _Harness();
      final engine = await startedEngine();
      String? endReason;
      var ended = false;
      h.sig.attach(
        callId: 'c',
        peerId: 'u1',
        engine: engine,
        onRemoteEnd: (r) {
          ended = true;
          endReason = r;
        },
      );
      h.server(
        {'t': 'call.end', 'callId': 'c', 'from': 'u1', 'reason': 'hangup'},
      );
      await settle();
      expect(ended, isTrue);
      expect(endReason, 'hangup');
    });

    test('an engine error is reported, not thrown', () async {
      final h = _Harness();
      final engine = FakeCallEngine(); // not started: createAnswer throws
      Object? error;
      h.sig.attach(
        callId: 'c',
        peerId: 'u1',
        engine: engine,
        onError: (e) => error = e,
      );
      h.server({
        't': 'call.offer',
        'callId': 'c',
        'from': 'u1',
        'sdp': 'fake;gen=0;tracks=audio',
      });
      await settle();
      expect(error, isA<StateError>());
    });
  });
}
