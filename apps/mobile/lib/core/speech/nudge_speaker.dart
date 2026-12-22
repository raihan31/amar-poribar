import 'voice_service.dart';

/// Speaks a buzz phrase aloud when the incoming card (screen 6) opens (FR-NUDGE-02), unless the
/// user's quiet hours apply (FR-NUDGE-06). Never used in the background isolate.
class NudgeSpeaker {
  NudgeSpeaker(this._voice, {required this.quietNow});

  final VoiceService _voice;

  /// The user's quiet hours apply right now.
  final bool Function() quietNow;

  /// Speaks [phrase]. Returns false when nothing was said (quiet hours, empty phrase, no TTS).
  Future<bool> speak(String phrase) async {
    if (phrase.trim().isEmpty || quietNow()) return false;
    try {
      await _voice.speak(phrase);
      return true;
    } catch (_) {
      return false;
    }
  }

  Future<void> stop() async {
    try {
      await _voice.stopSpeaking();
    } catch (_) {}
  }
}
