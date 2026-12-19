// ignore_for_file: file_names
import 'package:amar_poribar/core/rtc/signaling.dart';
import 'package:amar_poribar/features/call/state/call_providers.dart';
import 'package:amar_poribar/features/call/ui/call_screen.dart';
import 'package:amar_poribar/features/call/ui/incoming_call_screen.dart';
import 'package:flutter/widgets.dart';

import '../helpers/call_ui_fakes.dart';
import 'golden_config.dart';

Widget _still(Widget child) => Builder(
      builder: (context) => MediaQuery(
        data: MediaQuery.of(context).copyWith(disableAnimations: true),
        child: child,
      ),
    );

void main() {
  final active = StubSession(
    const CallSessionState(
      phase: CallPhase.connected,
      callId: 'c1',
      video: true,
      peers: {
        'u-tanvir': CallPhase.connected,
        'u-ammu': CallPhase.connected,
        'u-dadi': CallPhase.connecting,
      },
    ),
  );
  goldenScreen(
    '5_video_call',
    _still(const CallScreen(callId: 'c1')),
    overrides: [
      callFamilyOverride,
      callSessionProvider.overrideWith((ref) => active),
      wakelockProvider.overrideWithValue(RecordingWakelockService()),
    ],
  );

  final ring = SessionRig();
  ring.session.ring(
    const CallInvite('c2', from: 'u-tanvir', video: true),
  );
  goldenScreen(
    '5_incoming_call',
    _still(IncomingCallScreen(session: ring.session)),
    overrides: [callFamilyOverride],
  );
}
