import 'package:amar_poribar/core/rtc/call_engine.dart';
import 'package:amar_poribar/core/rtc/signaling.dart';
import 'package:amar_poribar/core/vibration/vibration_engine.dart';
import 'package:amar_poribar/data/realtime/realtime_client.dart';
import 'package:amar_poribar/features/call/state/call_providers.dart';
import 'package:amar_poribar/features/call/ui/call_screen.dart';
import 'package:amar_poribar/features/call/widgets/quality_badge.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/call_ui_fakes.dart';
import '../../helpers/pump_app.dart';

const _connected = CallSessionState(
  phase: CallPhase.connected,
  callId: 'c1',
  video: true,
  peers: {
    'u-tanvir': CallPhase.connected,
    'u-ammu': CallPhase.connected,
    'u-dadi': CallPhase.connecting,
  },
);

Future<StubSession> _pumpActive(
  WidgetTester t, {
  CallSessionState state = _connected,
  RecordingAudioRoute? route,
  RecordingWakelockService? wake,
}) async {
  final session = StubSession(state);
  await pumpApp(
    t,
    const CallScreen(callId: 'c1'),
    overrides: [
      callFamilyOverride,
      callSessionProvider.overrideWith((ref) => session),
      audioRouteProvider.overrideWithValue(route ?? RecordingAudioRoute()),
      wakelockProvider.overrideWithValue(wake ?? RecordingWakelockService()),
    ],
  );
  await t.pump();
  await t.pump();
  return session;
}

void main() {
  testWidgets('controls are labelled in Bangla and sized 72/72/88', (t) async {
    await _pumpActive(t);
    expect(find.text('মাইক'), findsOneWidget);
    expect(find.text('ক্যামেরা'), findsOneWidget);
    expect(find.text('শেষ করুন'), findsOneWidget);
    expect(t.getSize(find.byKey(const Key('call-mic')).first).width, 72);
    expect(t.getSize(find.byKey(const Key('call-camera')).first).width, 72);
    expect(t.getSize(find.byKey(const Key('call-end')).first).width, 88);
    expect(find.text('তানভীর'), findsWidgets);
    expect(find.text('রিয়াদ · ০০:০০'), findsOneWidget);
    expect(find.text('আম্মু যোগ দিয়েছেন'), findsOneWidget);
    expect(find.text('দাদি আসছেন…'), findsOneWidget);
    expect(find.text('আপনি'), findsOneWidget);
  });

  testWidgets('the call timer counts in Bangla digits', (t) async {
    await _pumpActive(t);
    await t.pump(const Duration(seconds: 65));
    expect(find.text('রিয়াদ · ০১:০৫'), findsOneWidget);
  });

  testWidgets('quality badge words for every level', (t) async {
    const cases = {
      QualityLevel.good: 'ভালো সংযোগ',
      QualityLevel.weak: 'দুর্বল সংযোগ',
      QualityLevel.none: 'সংযোগ নেই',
    };
    for (final e in cases.entries) {
      await pumpApp(
        t,
        Scaffold(
          body: QualityBadge(
            quality: CallQuality(level: e.key, mode: CallMode.video360),
          ),
        ),
      );
      expect(find.text(e.value), findsOneWidget, reason: e.key.name);
    }
    await pumpApp(
      t,
      const Scaffold(
        body: QualityBadge(
          quality:
              CallQuality(level: QualityLevel.weak, mode: CallMode.audioOnly),
        ),
      ),
    );
    expect(find.text('শুধু কথা চলছে'), findsOneWidget);
  });

  testWidgets('the badge follows the engine quality', (t) async {
    final s = await _pumpActive(t);
    expect(find.text('ভালো সংযোগ'), findsOneWidget);
    s.emitQuality(
      const CallQuality(level: QualityLevel.weak, mode: CallMode.video240),
    );
    await t.pump();
    await t.pump();
    expect(find.text('দুর্বল সংযোগ'), findsOneWidget);
  });

  testWidgets('mic off shows a slash icon and the word "বন্ধ"', (t) async {
    final s = await _pumpActive(t);
    expect(find.text('বন্ধ'), findsNothing);
    expect(find.byIcon(Icons.mic_off_outlined), findsNothing);
    await t.tap(find.byKey(const Key('call-mic')));
    await t.pump();
    expect(find.text('বন্ধ'), findsOneWidget);
    expect(find.byIcon(Icons.mic_off_outlined), findsOneWidget);
    expect(s.micEnabled, isFalse);
  });

  testWidgets('end button hangs up; speaker chip is 56 dp and routes audio',
      (t) async {
    final route = RecordingAudioRoute();
    final s = await _pumpActive(t, route: route);
    await t.tap(find.byKey(const Key('call-end')));
    expect(s.hangUps, 1);
    expect(t.getSize(find.byKey(const Key('call-speaker'))).height, 56);
    expect(find.text('স্পিকার'), findsOneWidget);
    await t.tap(find.byKey(const Key('call-speaker')));
    expect(route.choices, [true]);
  });

  testWidgets('the screen stays on during the call', (t) async {
    final wake = RecordingWakelockService();
    await _pumpActive(t, wake: wake);
    expect(wake.enabled, isTrue);
    await t.pumpWidget(const SizedBox());
    expect(wake.enabled, isFalse);
  });

  testWidgets('busy callee: "ব্যস্ত আছেন" and a buzz button', (t) async {
    final rig = SessionRig(sendError: const RealtimeError('busy'));
    await t.runAsync(
      () => rig.session.start(
        familyId: 'f-rahim',
        to: ['u-tanvir'],
        video: true,
      ),
    );
    final id = rig.session.state.callId!;
    await pumpApp(
      t,
      CallScreen(callId: id),
      overrides: [
        callFamilyOverride,
        callSessionProvider.overrideWith((ref) => rig.session),
        wakelockProvider.overrideWithValue(RecordingWakelockService()),
      ],
    );
    await t.pump();
    await t.pump();
    expect(rig.session.state.endReason, CallEndReason.busy);
    expect(find.text('ব্যস্ত আছেন'), findsOneWidget);
    expect(find.text('কম্পন দিন'), findsOneWidget);
  });

  testWidgets('incoming: vibrates until answered', (t) async {
    final rig = SessionRig();
    final vib = RecordingVibrationEngine();
    rig.session.ring(const CallInvite('c9', from: 'u-tanvir', video: true));
    await pumpApp(
      t,
      const CallScreen(callId: 'c9'),
      overrides: [
        callFamilyOverride,
        callSessionProvider.overrideWith((ref) => rig.session),
        vibrationEngineProvider.overrideWithValue(vib),
        wakelockProvider.overrideWithValue(RecordingWakelockService()),
      ],
    );
    await t.pump();
    await t.pump();
    expect(vib.ringing, isTrue);
    expect(vib.patterns.single, [0, 800, 400, 800]);
    expect(find.text('তানভীর ভিডিও কল করছেন'), findsOneWidget);
    expect(find.text('ধরুন'), findsOneWidget);
    expect(find.text('কাটুন'), findsOneWidget);
    expect(t.getSize(find.byKey(const Key('incoming-call-accept'))).width, 88);
    expect(t.getSize(find.byKey(const Key('incoming-call-decline'))).width, 88);
    expect(
      t.getSize(find.byKey(const Key('incoming-call-avatar'))).width,
      128,
    );
    await t.tap(find.byKey(const Key('incoming-call-accept')));
    await t.pump();
    expect(vib.ringing, isFalse);
    expect(rig.session.state.phase, isNot(CallPhase.incoming));
  });

  testWidgets('incoming: declining stops the vibration and rejects', (t) async {
    final rig = SessionRig();
    final vib = RecordingVibrationEngine();
    rig.session.ring(const CallInvite('c9', from: 'u-tanvir', video: true));
    await pumpApp(
      t,
      const CallScreen(callId: 'c9'),
      overrides: [
        callFamilyOverride,
        callSessionProvider.overrideWith((ref) => rig.session),
        vibrationEngineProvider.overrideWithValue(vib),
        wakelockProvider.overrideWithValue(RecordingWakelockService()),
      ],
    );
    await t.pump();
    await t.tap(find.byKey(const Key('incoming-call-decline')));
    await t.pump();
    expect(vib.ringing, isFalse);
    expect(rig.session.state.endReason, CallEndReason.declined);
  });

  testWidgets('an unanswered ring times out at 45 s as missed', (t) async {
    final rig = SessionRig();
    final vib = RecordingVibrationEngine();
    rig.session.ring(const CallInvite('c9', from: 'u-tanvir', video: true));
    await pumpApp(
      t,
      const CallScreen(callId: 'c9'),
      overrides: [
        callFamilyOverride,
        callSessionProvider.overrideWith((ref) => rig.session),
        vibrationEngineProvider.overrideWithValue(vib),
        wakelockProvider.overrideWithValue(RecordingWakelockService()),
      ],
    );
    await t.pump();
    await t.pump(const Duration(seconds: 44));
    expect(vib.ringing, isTrue);
    expect(rig.session.state.phase, CallPhase.incoming);
    await t.pump(const Duration(seconds: 1));
    expect(vib.ringing, isFalse);
    expect(rig.session.state.phase, CallPhase.ended);
    expect(rig.session.state.endReason, CallEndReason.cancelled);
    // Nothing was sent: not an answer, not a decline.
    expect(rig.sent, isEmpty);
  });
}
