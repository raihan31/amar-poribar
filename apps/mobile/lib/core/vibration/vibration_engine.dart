import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:vibration/vibration.dart';

/// Buzz strength and its Android vibration pattern in ms, off/on alternating (SRS FR-NUDGE-02).
/// The wire value (`POST /v1/families/:id/nudges`) is [name].
enum Intensity {
  soft([0, 200]),
  medium([0, 300, 150, 300]),
  strong([0, 500, 200, 500, 200, 500]);

  const Intensity(this.pattern);

  final List<int> pattern;

  /// `soft` | `medium` | `strong`; anything else (older `normal`) is [medium].
  static Intensity fromWire(String? value) => switch (value) {
        'soft' => soft,
        'strong' => strong,
        _ => medium,
      };
}

/// The incoming-call ring, repeated from its start (`repeat: 0`) until cancelled.
const callRingPattern = [0, 800, 400, 800];

/// The phone's vibrator (FR-NUDGE-02, -08): the live preview on screen 2, a buzz received while
/// the app is open (foreground handler) or closed (FCM background handler), and the call ring.
abstract class VibrationEngine {
  Future<bool> hasVibrator();

  /// Plays the pattern of [i] once.
  Future<void> play(Intensity i);

  /// Plays [callRingPattern] over and over until [cancel].
  Future<void> ring();

  /// Stops whatever is playing.
  Future<void> cancel();
}

/// The platform vibrator through the `vibration` plugin. Never throws: a phone without a
/// vibrator (or a missing plugin) simply stays still.
class DeviceVibrationEngine implements VibrationEngine {
  const DeviceVibrationEngine();

  @override
  Future<bool> hasVibrator() async {
    try {
      return await Vibration.hasVibrator();
    } catch (_) {
      return false;
    }
  }

  @override
  Future<void> play(Intensity i) => _vibrate(i.pattern, -1);

  @override
  Future<void> ring() => _vibrate(callRingPattern, 0);

  Future<void> _vibrate(List<int> pattern, int repeat) async {
    try {
      await Vibration.vibrate(pattern: pattern, repeat: repeat);
    } catch (_) {}
  }

  @override
  Future<void> cancel() async {
    try {
      await Vibration.cancel();
    } catch (_) {}
  }
}

/// Records every pattern played (tests).
class RecordingVibrationEngine implements VibrationEngine {
  RecordingVibrationEngine({this.available = true});

  final bool available;

  /// Patterns passed to [play] (and [callRingPattern] for [ring]), in order.
  final List<List<int>> patterns = [];
  int cancels = 0;

  /// [ring] was called and not cancelled since.
  bool ringing = false;

  @override
  Future<bool> hasVibrator() async => available;

  @override
  Future<void> play(Intensity i) async => patterns.add(i.pattern);

  @override
  Future<void> ring() async {
    patterns.add(callRingPattern);
    ringing = true;
  }

  @override
  Future<void> cancel() async {
    cancels++;
    ringing = false;
  }
}

/// The app's vibrator; tests override it with [RecordingVibrationEngine].
final vibrationEngineProvider = Provider<VibrationEngine>((ref) {
  const engine = DeviceVibrationEngine();
  ref.onDispose(() => unawaited(engine.cancel()));
  return engine;
});
