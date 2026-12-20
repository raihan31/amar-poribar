import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/theme/tokens.dart';
import '../state/billing_providers.dart';

/// "এ মাসের এআই শেষ। হাতে লিখে বা অফলাইন কথায় চলবে।" Shown only when `aiUsedMonth >=
/// aiQuotaMonth` in the cached entitlements. Reusable on A3, D6 and B5; [onTap] (optional) opens
/// the plans. Board: Plans.dc.html (top card).
class QuotaCard extends ConsumerWidget {
  const QuotaCard({super.key, this.onTap, this.margin});

  final VoidCallback? onTap;
  final EdgeInsetsGeometry? margin;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (!ref.watch(aiQuotaUsedUpProvider)) return const SizedBox.shrink();
    final text = context.l10n.plan_quota;
    final card = Container(
      key: const Key('quota_card'),
      margin: margin ?? const EdgeInsets.fromLTRB(20, 4, 20, 0),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: AppTokens.amberTint,
        borderRadius: BorderRadius.circular(18),
      ),
      child: Row(
        children: [
          const ExcludeSemantics(
            child: Icon(
              Icons.warning_amber_rounded,
              size: 28,
              color: AppTokens.amberInk,
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              text,
              style: const TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w700,
                height: 1.3,
                color: AppTokens.amberInk,
              ),
            ),
          ),
        ],
      ),
    );
    if (onTap == null) return Semantics(container: true, child: card);
    return Semantics(
      button: true,
      label: text,
      excludeSemantics: true,
      onTap: onTap,
      child: InkWell(
        borderRadius: BorderRadius.circular(18),
        onTap: onTap,
        child: card,
      ),
    );
  }
}
