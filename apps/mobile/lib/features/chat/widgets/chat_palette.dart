import 'package:flutter/material.dart';

import '../../../core/theme/dark_tokens.dart';
import '../../../core/theme/tokens.dart';

/// Colours of the chat thread in light and dark. Board: Chat.dc.html.
class ChatPalette {
  const ChatPalette._({
    required this.bg,
    required this.header,
    required this.ink,
    required this.muted,
    required this.border,
    required this.bubble,
    required this.mine,
    required this.onMine,
    required this.green,
    required this.onGreen,
    required this.greenTint,
    required this.onGreenTint,
    required this.buzzTint,
    required this.onBuzzTint,
    required this.chip,
    required this.dark,
  });

  final Color bg;
  final Color header;
  final Color ink;
  final Color muted;
  final Color border;

  /// Someone else's bubble.
  final Color bubble;

  /// My bubble and its text.
  final Color mine;
  final Color onMine;

  /// Play buttons and waveform.
  final Color green;
  final Color onGreen;

  /// Expense card and the header video button.
  final Color greenTint;
  final Color onGreenTint;

  /// Buzz card.
  final Color buzzTint;
  final Color onBuzzTint;

  /// Day chip background.
  final Color chip;
  final bool dark;

  /// Video bubble background (same in both themes: the thumbnail stand-in).
  static const Color video = Color(0xFF173F6B);

  static const light = ChatPalette._(
    bg: AppTokens.bg,
    header: AppTokens.white,
    ink: AppTokens.ink,
    muted: AppTokens.muted,
    border: AppTokens.border,
    bubble: AppTokens.white,
    mine: AppTokens.green,
    onMine: AppTokens.white,
    green: AppTokens.green,
    onGreen: AppTokens.white,
    greenTint: AppTokens.greenTint,
    onGreenTint: AppTokens.deepGreen,
    buzzTint: AppTokens.amberTint,
    onBuzzTint: AppTokens.amberInk,
    chip: Color(0xFFF1E6D3),
    dark: false,
  );

  static const darkPalette = ChatPalette._(
    bg: DarkTokens.bg,
    header: DarkTokens.surface,
    ink: DarkTokens.ink,
    muted: DarkTokens.muted,
    border: DarkTokens.border,
    bubble: DarkTokens.surface,
    mine: DarkTokens.green,
    onMine: DarkTokens.bg,
    green: DarkTokens.green,
    onGreen: DarkTokens.bg,
    greenTint: DarkTokens.greenTint,
    onGreenTint: DarkTokens.green,
    buzzTint: Color(0xFF3D2C12),
    onBuzzTint: DarkTokens.amber,
    chip: DarkTokens.surface,
    dark: true,
  );

  static ChatPalette of(BuildContext context) =>
      Theme.of(context).brightness == Brightness.dark ? darkPalette : light;
}
