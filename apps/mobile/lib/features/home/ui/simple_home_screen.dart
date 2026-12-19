import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../app/redirects.dart';
import '../../../core/l10n/l10n_x.dart';
import '../../../core/speech/auto_speak.dart';
import '../../../core/theme/tokens.dart';
import '../../../ui/big_mic_button.dart';
import '../../../ui/icon_tile.dart';
import '../../settings/state/preferences_controller.dart';

/// D3 · Simple mode home: one huge microphone, four picture tiles, everything spoken
/// (FR-VOICE-09, FR-HOME-01 variant). Board: SimpleHome.dc.html. Shown at `/home` while Simple
/// mode is on; the tab bar is hidden here.
class SimpleHomeScreen extends ConsumerWidget {
  const SimpleHomeScreen({super.key});

  static const double micSize = 160;
  static const double tileIcon = 48;
  static const double tileLabel = 20;
  static const double linkHeight = 72;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    Widget tile(
      IconData icon,
      String label,
      VoidCallback onTap, {
      Color color = AppTokens.greenTint,
      Color fg = AppTokens.deepGreen,
    }) =>
        Expanded(
          child: IconTile(
            icon: icon,
            label: label,
            onTap: onTap,
            iconSize: tileIcon,
            labelSize: tileLabel,
            color: color,
            foreground: fg,
          ),
        );

    return Scaffold(
      backgroundColor: AppTokens.bg,
      body: SafeArea(
        child: CustomScrollView(
          slivers: [
            SliverFillRemaining(
              hasScrollBody: false,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 20),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    // Spoken once when the screen appears.
                    AutoSpeak(text: l10n.simple_speakHint),
                    const SizedBox(height: 8),
                    Align(
                      alignment: Alignment.centerRight,
                      child: Semantics(
                        container: true,
                        button: true,
                        label: l10n.simple_normalMode,
                        excludeSemantics: true,
                        onTap: () => _leave(ref),
                        child: TextButton(
                          onPressed: () => _leave(ref),
                          style: TextButton.styleFrom(
                            minimumSize: const Size(72, linkHeight),
                            foregroundColor: AppTokens.muted,
                          ),
                          child: Text(
                            l10n.simple_normalMode,
                            style: const TextStyle(
                              fontSize: 17,
                              fontWeight: FontWeight.w600,
                              decoration: TextDecoration.underline,
                            ),
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(height: 4),
                    Wrap(
                      alignment: WrapAlignment.spaceBetween,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      runSpacing: 8,
                      children: [
                        Text(
                          l10n.common_appName,
                          style: const TextStyle(
                            fontSize: 30,
                            fontWeight: FontWeight.w700,
                            color: AppTokens.green,
                          ),
                        ),
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 12,
                            vertical: 6,
                          ),
                          decoration: BoxDecoration(
                            color: AppTokens.greenTint,
                            borderRadius: BorderRadius.circular(18),
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              const Icon(
                                Icons.volume_up,
                                size: 20,
                                color: AppTokens.deepGreen,
                              ),
                              const SizedBox(width: 6),
                              Text(
                                l10n.simple_badge,
                                style: const TextStyle(
                                  fontSize: 14,
                                  fontWeight: FontWeight.w700,
                                  color: AppTokens.deepGreen,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 20),
                    Center(
                      child: BigMicButton.huge(
                        size: micSize,
                        label: l10n.simple_speak,
                        onPressed: () => context.push(Routes.addVoice),
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      l10n.simple_speakHint,
                      textAlign: TextAlign.center,
                      style: const TextStyle(
                        fontSize: 18,
                        color: AppTokens.muted,
                      ),
                    ),
                    const SizedBox(height: 16),
                    IntrinsicHeight(
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          tile(
                            Icons.vibration,
                            l10n.simple_buzz,
                            () => context.push(Routes.buzz),
                            color: AppTokens.amberTint,
                            fg: AppTokens.amberInk,
                          ),
                          const SizedBox(width: 12),
                          tile(
                            Icons.chat_bubble_outline,
                            l10n.simple_chat,
                            () => context.go(Routes.talk),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 12),
                    IntrinsicHeight(
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          tile(
                            Icons.volume_up,
                            l10n.simple_summary,
                            () => context.push(Routes.summary),
                          ),
                          const SizedBox(width: 12),
                          tile(
                            Icons.format_list_bulleted,
                            l10n.simple_spending,
                            () => context.go(Routes.list),
                          ),
                        ],
                      ),
                    ),
                    const Spacer(),
                    const SizedBox(height: 20),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  /// Leaving Simple mode restores the normal home at once (FR-VOICE-09).
  void _leave(WidgetRef ref) =>
      ref.read(preferencesProvider.notifier).setSimpleMode(false);
}
