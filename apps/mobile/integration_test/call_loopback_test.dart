// Emulator job (T-MOB-68): two real WebRtcCallEngines in one app, joined in memory, connect over
// a local host candidate (no TURN) and receive each other's tracks.
//
// Run: flutter test integration_test/call_loopback_test.dart -d <emulator>
// Needs camera and microphone permissions granted on the device.
import 'dart:async';

import 'package:amar_poribar/core/rtc/call_engine.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('two peer connections exchange media over loopback', (t) async {
    // Unreachable STUN: only host candidates are gathered, which is all loopback needs.
    const servers = [
      IceServer(urls: ['stun:127.0.0.1:3478']),
    ];
    final caller = WebRtcCallEngine();
    final callee = WebRtcCallEngine();
    final callerTracks = <String>{};
    final calleeTracks = <String>{};
    final connected = Completer<void>();
    // Candidates wait until both descriptions are set (as PeerLink does).
    var negotiated = false;
    final toCallee = <IceCandidate>[];
    final toCaller = <IceCandidate>[];

    caller.events.listen((e) {
      switch (e) {
        case LocalIceCandidate(:final candidate):
          if (negotiated) {
            unawaited(callee.addIceCandidate(candidate));
          } else {
            toCallee.add(candidate);
          }
        case RemoteTrackAdded(:final kind):
          callerTracks.add(kind);
        case ConnectionStateChanged(:final state):
          if (state == CallConnectionState.connected &&
              !connected.isCompleted) {
            connected.complete();
          }
      }
    });
    callee.events.listen((e) {
      switch (e) {
        case LocalIceCandidate(:final candidate):
          if (negotiated) {
            unawaited(caller.addIceCandidate(candidate));
          } else {
            toCaller.add(candidate);
          }
        case RemoteTrackAdded(:final kind):
          calleeTracks.add(kind);
        case ConnectionStateChanged():
          break;
      }
    });

    // Fail fast when the camera or microphone permission is missing (the system dialog would block forever).
    await caller
        .start(video: true, servers: servers)
        .timeout(const Duration(seconds: 30));
    await callee
        .start(video: true, servers: servers)
        .timeout(const Duration(seconds: 30));
    final offer = await caller.createOffer();
    final answer = await callee.createAnswer(offer);
    await caller.setRemoteAnswer(answer);
    negotiated = true;
    for (final c in toCallee) {
      await callee.addIceCandidate(c);
    }
    for (final c in toCaller) {
      await caller.addIceCandidate(c);
    }

    await connected.future.timeout(const Duration(seconds: 10));
    await Future<void>.delayed(const Duration(seconds: 1));
    expect(callerTracks, containsAll(['audio', 'video']));
    expect(calleeTracks, containsAll(['audio', 'video']));

    await caller.end();
    await callee.end();
  });
}
