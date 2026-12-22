// ignore_for_file: file_names
import 'package:amar_poribar/features/chat/ui/voice_note_screen.dart';

import 'golden_config.dart';

/// VoiceNote.dc.html: recording at ০:১২ with the board's loud and quiet bars.
void main() {
  goldenScreen(
    '4_voice_note',
    const VoiceNoteScreen(
      conversationId: 'c-all',
      previewElapsedMs: 12000,
      previewLevels: [
        0.2, 0.45, 0.8, 0.4, 0.93, 0.6, 0.27, 0.73, 0.45, 1.0, 0.53, 0.2, //
        0.67, 0.4, 0.13,
      ],
    ),
  );
}
