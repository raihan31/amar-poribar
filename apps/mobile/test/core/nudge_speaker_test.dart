import 'package:amar_poribar/core/speech/nudge_speaker.dart';
import 'package:flutter_test/flutter_test.dart';

import '../helpers/fake_voice_service.dart';

void main() {
  test('speaks the phrase once when not quiet', () async {
    final voice = FakeVoiceService();
    final s = NudgeSpeaker(voice, quietNow: () => false);
    expect(await s.speak('খেতে আসুন'), isTrue);
    expect(voice.spoken, ['খেতে আসুন']);
  });

  test('quiet hours: no speech (FR-NUDGE-06)', () async {
    final voice = FakeVoiceService();
    final s = NudgeSpeaker(voice, quietNow: () => true);
    expect(await s.speak('খেতে আসুন'), isFalse);
    expect(voice.spoken, isEmpty);
  });

  test('empty phrase is not spoken', () async {
    final voice = FakeVoiceService();
    expect(
      await NudgeSpeaker(voice, quietNow: () => false).speak('  '),
      isFalse,
    );
    expect(voice.spoken, isEmpty);
  });
}
