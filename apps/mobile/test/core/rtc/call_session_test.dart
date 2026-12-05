import 'package:amar_poribar/core/rtc/call_engine.dart';
import 'package:amar_poribar/core/rtc/call_session.dart';
import 'package:amar_poribar/core/rtc/ice_provider.dart';
import 'package:amar_poribar/core/rtc/quality_monitor.dart' show StatsSample;
import 'package:amar_poribar/core/rtc/signaling.dart';
import 'package:amar_poribar/data/realtime/realtime_client.dart';
import 'package:amar_poribar/domain/models/api/comms.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/fake_call_engine.dart';
import '../../helpers/fake_realtime_server.dart';

Future<void> settle() async {
  for (var i = 0; i < 60; i++) {
    await Future<void>.delayed(Duration.zero);
  }
}

/// One family member's phone: socket, signalling, ICE and a session factory.
class _Phone {
  _Phone(this.userId, this.server, this.turn) {
    client = RealtimeClient(
      connector: server.connect,
      accessToken: () async => 'tok-$userId',
      refreshToken: (_) async => null,
      deviceId: () async => 'dev-$userId',
      familyId: 'fam',
    );
    signaling = Signaling.fromClient(client);
    ice = IceProvider(
      fetch: () async {
        if (failIce) throw Exception('503');
        final issued = turn.issue(userId);
        if (!badCredential) return issued;
        // Wrong secret on the server: well-formed, but TURN refuses it.
        return IceServers(
          ttlSeconds: issued.ttlSeconds,
          iceServers: [
            for (final s in issued.iceServers)
              IceServer(
                urls: s.urls,
                username: s.username,
                credential: s.credential == null ? null : 'wrong',
              ),
          ],
        );
      },
    );
    signaling.signals
        .where((s) => s is CallInvite)
        .listen((s) => invites.add(s as CallInvite));
  }

  final String userId;
  final FakeRealtimeServer server;
  final FakeTurnServer turn;
  bool camera = true;
  bool failIce = false;
  bool badCredential = false;
  late final RealtimeClient client;
  late final Signaling signaling;
  late final IceProvider ice;
  final invites = <CallInvite>[];

  CallSession session({Duration grace = const Duration(milliseconds: 40)}) =>
      CallSession(
        selfId: userId,
        signaling: signaling,
        ice: ice,
        engineFactory: () => FakeCallEngine(turn: turn, name: userId),
        media: ({required bool wantVideo}) async => (mic: true, camera: camera),
        reconnectGrace: grace,
      );
}

class _World {
  _World() {
    relay = FakeCallRelay(
      server,
      users: {'tok-a': 'a', 'tok-b': 'b', 'tok-c': 'c'},
    );
    a = _Phone('a', server, turn);
    b = _Phone('b', server, turn);
  }
  final server = FakeRealtimeServer();
  final turn = FakeTurnServer();
  late final FakeCallRelay relay;
  late final _Phone a;
  late final _Phone b;

  Future<void> connect() async {
    await a.client.connect();
    await b.client.connect();
    await settle();
  }

  /// A calls B and B answers. Returns both sessions.
  Future<(CallSession, CallSession)> call({bool video = true}) async {
    final sa = a.session();
    await sa.start(familyId: 'fam', to: ['b'], video: video);
    await settle();
    final sb = b.session()..ring(b.invites.single);
    await sb.accept();
    await settle();
    return (sa, sb);
  }

  Future<void> dispose() async {
    await a.client.dispose();
    await b.client.dispose();
  }
}

void main() {
  late _World w;
  setUp(() async {
    w = _World();
    await w.connect();
  });
  tearDown(() => w.dispose());

  test(
      'AC-32 client: invite, accept, offer/answer/ICE exchanged, media tracks present',
      () async {
    final (sa, sb) = await w.call();

    final invite = w.server.framesOfType('call.invite').single;
    expect(invite, containsPair('to', ['b']));
    expect(invite, containsPair('mode', 'video'));
    expect(w.server.framesOfType('call.accept'), hasLength(1));
    expect(w.server.framesOfType('call.offer'), hasLength(1));
    expect(w.server.framesOfType('call.answer'), hasLength(1));
    final ice = w.server.framesOfType('call.ice');
    expect(
      ice.map((f) => f['to']).toSet(),
      {'a', 'b'},
      reason: 'trickle ICE both ways',
    );

    expect(sa.state.phase, CallPhase.connected);
    expect(sb.state.phase, CallPhase.connected);
    final ea = sa.engines['b']! as FakeCallEngine;
    final eb = sb.engines['a']! as FakeCallEngine;
    expect(ea.remoteTracks, {'audio', 'video'});
    expect(eb.remoteTracks, {'audio', 'video'});
    expect(ea.servers.any((s) => s.urls.first.startsWith('turn')), isTrue);

    await sa.hangUp();
    await settle();
    expect(sa.state.endReason, CallEndReason.hangup);
    expect(sb.state.phase, CallPhase.ended);
    expect(sb.state.endReason, CallEndReason.remoteHangup);
    expect(ea.ended && eb.ended, isTrue);
  });

  test('AC-32: invalid TURN credentials fail closed after one ICE restart',
      () async {
    w.a.badCredential = true;
    w.b.badCredential = true;
    final sa = w.a.session();
    await sa.start(familyId: 'fam', to: ['b'], video: true);
    await settle();
    final sb = w.b.session()..ring(w.b.invites.single);
    await sb.accept();
    await settle();
    await Future<void>.delayed(const Duration(milliseconds: 100));
    await settle();

    expect(sa.state.phase, CallPhase.ended);
    expect(sa.state.endReason, CallEndReason.failed);
    expect(sb.state.phase, CallPhase.ended);
    expect(
      w.server.framesOfType('call.offer'),
      hasLength(2),
      reason: 'one ICE restart',
    );
    expect(
      w.server.framesOfType('call.end').map((f) => f['reason']),
      contains('failed'),
    );
    expect(sa.engines, isEmpty);
  });

  test('no ICE credentials: the call fails before ringing anyone', () async {
    w.a.failIce = true;
    final sa = w.a.session();
    await sa.start(familyId: 'fam', to: ['b'], video: true);
    await settle();
    expect(sa.state.endReason, CallEndReason.iceUnavailable);
    expect(w.server.framesOfType('call.invite'), isEmpty);
  });

  test('camera denied: the call goes ahead audio-only', () async {
    w.a.camera = false;
    final (sa, sb) = await w.call();
    expect(sa.state.video, isFalse);
    expect(w.server.framesOfType('call.invite').single['mode'], 'audio');
    final ea = sa.engines['b']! as FakeCallEngine;
    final eb = sb.engines['a']! as FakeCallEngine;
    expect(ea.video, isFalse);
    expect(eb.remoteTracks, {'audio'});
    expect(sa.state.phase, CallPhase.connected);
  });

  test('busy callee ends the call as busy', () async {
    w.relay.busy.add('b');
    final sa = w.a.session();
    await sa.start(familyId: 'fam', to: ['b'], video: true);
    await settle();
    expect(sa.state.endReason, CallEndReason.busy);
    expect(w.b.invites, isEmpty);
  });

  test('declined call ends as declined on both sides', () async {
    final sa = w.a.session();
    await sa.start(familyId: 'fam', to: ['b'], video: true);
    await settle();
    final sb = w.b.session()..ring(w.b.invites.single);
    expect(sb.state.phase, CallPhase.incoming);
    await sb.reject();
    await settle();
    expect(sb.state.endReason, CallEndReason.declined);
    expect(sa.state.endReason, CallEndReason.declined);
  });

  test('call.cancel stops the ring', () async {
    final sa = w.a.session();
    await sa.start(familyId: 'fam', to: ['b'], video: true);
    await settle();
    final sb = w.b.session()..ring(w.b.invites.single);
    w.server.serverSend({'t': 'call.cancel', 'callId': sa.state.callId});
    await settle();
    expect(sb.state.endReason, CallEndReason.cancelled);
  });

  test('disconnected for the grace period: one ICE restart reconnects',
      () async {
    final (sa, sb) = await w.call();
    final ea = sa.engines['b']! as FakeCallEngine;
    final eb = sb.engines['a']! as FakeCallEngine;
    ea.simulateDisconnect();
    eb.simulateDisconnect();
    await settle();
    expect(sa.state.phase, CallPhase.reconnecting);

    await Future<void>.delayed(const Duration(milliseconds: 60));
    await settle();
    expect(ea.iceRestarts, 1);
    expect(sa.state.phase, CallPhase.connected);
    expect(sb.state.phase, CallPhase.connected);
  });

  test('no recovery after the ICE restart: the call fails', () async {
    final (sa, sb) = await w.call();
    final ea = sa.engines['b']! as FakeCallEngine;
    final eb = sb.engines['a']! as FakeCallEngine;
    ea.holdConnection = true;
    eb.holdConnection = true;
    ea.simulateDisconnect();
    eb.simulateDisconnect();
    await settle();
    await Future<void>.delayed(const Duration(milliseconds: 150));
    await settle();
    expect(ea.iceRestarts, 1);
    expect(sa.state.endReason, CallEndReason.failed);
    expect(sb.state.phase, CallPhase.ended);
  });

  test('controls reach the engine', () async {
    final (sa, _) = await w.call();
    final ea = sa.engines['b']! as FakeCallEngine;
    await sa.setMicEnabled(false);
    await sa.setCameraEnabled(false);
    await sa.switchCamera();
    expect(ea.micEnabled, isFalse);
    expect(ea.cameraEnabled, isFalse);
    expect(ea.cameraSwitches, 1);
  });

  test('quality follows the engine stats', () async {
    final (sa, _) = await w.call();
    final ea = sa.engines['b']! as FakeCallEngine;
    final seen = <CallQuality>[];
    sa.quality.listen(seen.add);
    final t0 = DateTime.utc(2026);
    for (var s = 2; s <= 6; s += 2) {
      ea.injectStats(
        StatsSample(at: t0.add(Duration(seconds: s)), packetLossPercent: 20),
      );
    }
    await settle();
    expect(seen.last.mode, CallMode.audioOnly);
  });

  test('mesh by design: at most 4 people, one engine per peer', () async {
    final sa = w.a.session();
    expect(
      () => sa.start(familyId: 'fam', to: ['b', 'c', 'd', 'e'], video: true),
      throwsArgumentError,
    );
    final s2 = w.a.session();
    await s2.start(familyId: 'fam', to: ['b', 'c'], video: true);
    await settle();
    expect(s2.engines.keys.toSet(), {'b', 'c'});
    expect(CallSession.maxParticipants, 4);
  });
}
