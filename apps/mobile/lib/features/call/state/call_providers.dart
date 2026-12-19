import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart' show Helper;
import 'package:wakelock_plus/wakelock_plus.dart';

import '../../../core/rtc/call_session.dart';

export '../../../core/rtc/call_session.dart'
    show CallSession, CallSessionState, CallPhase, CallEndReason;

/// The call on screen (route `/call/:callId`). Null until a call is started or rung in; the
/// entry points and the incoming-invite handler (T-MOB-70) override or feed this. The screens
/// show nothing and leave when it is null or belongs to another call id.
final callSessionProvider = StateProvider<CallSession?>((ref) => null);

/// Keeps the screen on while a call is up (task step 4).
abstract interface class WakelockService {
  Future<void> enable();
  Future<void> disable();
}

class DeviceWakelockService implements WakelockService {
  const DeviceWakelockService();

  @override
  Future<void> enable() async {
    try {
      await WakelockPlus.enable();
    } catch (_) {}
  }

  @override
  Future<void> disable() async {
    try {
      await WakelockPlus.disable();
    } catch (_) {}
  }
}

/// Records enable/disable (tests).
class RecordingWakelockService implements WakelockService {
  bool enabled = false;
  int enables = 0;

  @override
  Future<void> enable() async {
    enabled = true;
    enables++;
  }

  @override
  Future<void> disable() async => enabled = false;
}

final wakelockProvider =
    Provider<WakelockService>((ref) => const DeviceWakelockService());

/// Earpiece or loudspeaker.
abstract interface class AudioRoute {
  Future<void> setSpeaker(bool on);
}

class DeviceAudioRoute implements AudioRoute {
  const DeviceAudioRoute();

  @override
  Future<void> setSpeaker(bool on) async {
    try {
      await Helper.setSpeakerphoneOn(on);
    } catch (_) {}
  }
}

/// Records the last choice (tests).
class RecordingAudioRoute implements AudioRoute {
  final choices = <bool>[];

  @override
  Future<void> setSpeaker(bool on) async => choices.add(on);
}

final audioRouteProvider =
    Provider<AudioRoute>((ref) => const DeviceAudioRoute());

/// How long an incoming call rings before it counts as missed (FR-VIDEO-01).
const callRingTimeout = Duration(seconds: 45);
