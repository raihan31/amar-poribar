import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../ui/banner_strip.dart';
import '../state/incoming_providers.dart';

/// "পর্দা বন্ধ থাকলেও কম্পন দেখতে অনুমতি দিন" with "অনুমতি দিন" (FR-NUDGE-08, FR-VIDEO-04).
/// [alwaysWhenWithheld] is the Settings variant; Home shows it only once, after a first buzz.
class FullScreenGuideStrip extends ConsumerWidget {
  const FullScreenGuideStrip({super.key, this.alwaysWhenWithheld = false});

  final bool alwaysWhenWithheld;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final visible = ref
            .watch(
              alwaysWhenWithheld
                  ? settingsGuideVisibleProvider
                  : homeGuideVisibleProvider,
            )
            .valueOrNull ??
        false;
    if (!visible) return const SizedBox.shrink();
    final l10n = context.l10n;
    return BannerStrip(
      kind: BannerKind.warn,
      text: l10n.buzz_incoming_guide,
      actionLabel: l10n.buzz_incoming_guideAllow,
      onAction: () => ref.read(fullScreenGuideProvider).allow(),
    );
  }
}
