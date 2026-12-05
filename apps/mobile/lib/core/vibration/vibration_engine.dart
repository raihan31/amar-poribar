import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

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

/// The phone's vibrator (FR-NUDGE-02, -08). T-MOB-41 uses it for the live preview on screen 2;
/// T-MOB-42 adds the plugin-backed device engine and the call ring.
abstract class VibrationEngine {
  Future<bool> hasVibrator();
  Future<void> play(Intensity i);
  Future<void> cancel();
}

/// Plays a pattern with the platform haptic call, one pulse per "on" segment. Used until the
/// `vibration` plugin engine of T-MOB-42 replaces it; it cannot set pulse length.
class HapticVibrationEngine implements VibrationEngine {
  final List<Timer> _timers = [];

  @override
  Future<bool> hasVibrator() async => true;

  @override
  Future<void> play(Intensity i) async {
    await cancel();
    var at = 0;
    for (var k = 0; k < i.pattern.length; k++) {
      if (k.isOdd) {
        _timers.add(
          Timer(
            Duration(milliseconds: at),
            () => unawaited(HapticFeedback.vibrate()),
          ),
        );
      }
      at += i.pattern[k];
    }
  }

  @override
  Future<void> cancel() async {
    for (final t in _timers) {
      t.cancel();
    }
    _timers.clear();
  }
}

/// Records every pattern played (tests).
class RecordingVibrationEngine implements VibrationEngine {
  RecordingVibrationEngine({this.available = true});

  final bool available;

  /// Patterns passed to [play], in order.
  final List<List<int>> patterns = [];
  int cancels = 0;

  @override
  Future<bool> hasVibrator() async => available;

  @override
  Future<void> play(Intensity i) async => patterns.add(i.pattern);

  @override
  Future<void> cancel() async => cancels++;
}

/// The app's vibrator; tests override it with [RecordingVibrationEngine].
final vibrationEngineProvider = Provider<VibrationEngine>((ref) {
  final engine = HapticVibrationEngine();
  ref.onDispose(() => unawaited(engine.cancel()));
  return engine;
});
