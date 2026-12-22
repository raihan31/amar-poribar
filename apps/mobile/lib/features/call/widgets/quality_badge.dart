import 'package:flutter/material.dart';

import '../../../core/rtc/call_engine.dart' show CallQuality, QualityLevel;
import '../../../core/theme/tokens.dart';
import '../../../l10n/gen/app_localizations.dart';

/// Top-right connection badge: always words, never colour alone (FR-VIDEO-05).
class QualityBadge extends StatelessWidget {
  const QualityBadge({super.key, required this.quality, this.connecting});

  final CallQuality quality;

  /// Shown instead of the quality while the call is not up yet.
  final String? connecting;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final (bg, fg) = switch (quality.level) {
      QualityLevel.good => (AppTokens.statusOk, const Color(0xFF0B2512)),
      QualityLevel.weak => (AppTokens.amber, AppTokens.amberInk),
      QualityLevel.none => (AppTokens.dangerTint, AppTokens.dangerInk),
    };
    return Container(
      key: const Key('call-quality'),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
      decoration: BoxDecoration(
        color: connecting == null ? bg : AppTokens.border,
        borderRadius: BorderRadius.circular(14),
      ),
      child: Text(
        connecting ?? quality.label(l10n),
        style: TextStyle(
          fontSize: 14,
          fontWeight: FontWeight.w600,
          color: connecting == null ? fg : AppTokens.ink,
        ),
      ),
    );
  }
}
