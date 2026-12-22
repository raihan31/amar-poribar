import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../features/settings/state/ui_mode.dart';
import '../../presentation/providers/auth_provider.dart';
import '../theme/ui_scale.dart';

/// Reads [text] aloud once each time it appears, but only while Simple mode is on (FR-VOICE-09).
/// Shows nothing. Changing [text] speaks the new text; rebuilding with the same text does not.
class AutoSpeak extends ConsumerStatefulWidget {
  const AutoSpeak({super.key, required this.text});

  final String text;

  @override
  ConsumerState<AutoSpeak> createState() => _AutoSpeakState();
}

class _AutoSpeakState extends ConsumerState<AutoSpeak> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _speak());
  }

  @override
  void didUpdateWidget(AutoSpeak old) {
    super.didUpdateWidget(old);
    if (old.text != widget.text) _speak();
  }

  void _speak() {
    if (!mounted || widget.text.trim().isEmpty) return;
    // Speech is a convenience: a missing or failing engine never breaks the screen.
    try {
      if (ref.read(uiModeProvider) != UiScale.simple) return;
      ref.read(voiceServiceProvider).speak(widget.text).catchError((_) {});
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}
