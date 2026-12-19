import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/theme/ui_scale.dart';
import 'preferences_controller.dart';

/// The sizing mode in force: Simple when the saved preference or the live [uiScaleProvider] says
/// so (FR-VOICE-09). The preferences controller keeps the two in step, so entering or leaving
/// Simple mode from Welcome, Profile or Settings applies at once.
final uiModeProvider = Provider<UiScale>((ref) {
  final scale = ref.watch(uiScaleProvider);
  final pref = ref.watch(preferencesProvider.select((p) => p.simpleMode));
  return scale == UiScale.simple || pref ? UiScale.simple : UiScale.normal;
});

/// The text scaler for [mode]: 1.3 in Simple mode, otherwise whatever the system asked for.
TextScaler textScalerFor(UiScale mode, TextScaler system) =>
    mode == UiScale.simple ? TextScaler.linear(mode.textScale) : system;

/// Wraps the app so every screen sees the Simple-mode text scale. Used as `MaterialApp.builder`.
class UiModeScope extends ConsumerWidget {
  const UiModeScope({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final mode = ref.watch(uiModeProvider);
    final mq = MediaQuery.of(context);
    return MediaQuery(
      data: mq.copyWith(textScaler: textScalerFor(mode, mq.textScaler)),
      child: child,
    );
  }
}
