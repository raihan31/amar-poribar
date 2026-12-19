import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/speech/categories.dart';
import '../../../core/theme/tokens.dart';
import '../../../presentation/providers/auth_provider.dart';
import '../domain/rule_candidate.dart';
import '../state/rule_learn_controller.dart';

/// D7 · "remember this merchant?" Board: RuleLearn.dc.html. Big "হ্যাঁ" and "না"; "না" is not asked
/// again for the same merchant and category in this session. [onDone] runs after either answer.
class RuleLearnCard extends ConsumerWidget {
  const RuleLearnCard({super.key, required this.offer, this.onDone});

  final RuleOffer offer;
  final VoidCallback? onDone;

  Future<void> _yes(BuildContext context, WidgetRef ref) async {
    final l10n = context.l10n;
    final messenger = ScaffoldMessenger.maybeOf(context);
    final controller = ref.read(ruleLearnControllerProvider);
    onDone?.call();
    try {
      final sent = await controller.accept(offer);
      messenger?.showSnackBar(
        SnackBar(content: Text(sent ? l10n.rule_saved : l10n.rule_queued)),
      );
    } catch (_) {
      messenger?.showSnackBar(SnackBar(content: Text(l10n.rule_failed)));
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final to = categoryByKey(offer.categoryKey)?.nameBn ?? offer.categoryKey;
    final from = categoryByKey(offer.fromKey)?.nameBn;
    final question = l10n.rule_question(offer.merchant, to);

    Widget chip(String text, Color bg, Color fg) => Flexible(
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
            decoration: BoxDecoration(
              color: bg,
              borderRadius: BorderRadius.circular(14),
            ),
            child: Text(
              text,
              textAlign: TextAlign.center,
              style: TextStyle(
                fontSize: 20,
                fontWeight: FontWeight.w700,
                color: fg,
              ),
            ),
          ),
        );

    return Container(
      key: const Key('rule_card'),
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: AppTokens.white,
        borderRadius: BorderRadius.circular(28),
        border: Border.all(color: AppTokens.green, width: 3),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Row(
            children: [
              const Icon(
                Icons.auto_awesome_outlined,
                size: 22,
                color: AppTokens.muted,
              ),
              const SizedBox(width: 8),
              Text(
                l10n.rule_changed,
                style: const TextStyle(fontSize: 15, color: AppTokens.muted),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              if (from != null) ...[
                chip(from, const Color(0xFFF1E6D3), AppTokens.ink),
                const Padding(
                  padding: EdgeInsets.symmetric(horizontal: 10),
                  child: Icon(Icons.arrow_forward, size: 28),
                ),
              ],
              chip(to, AppTokens.amberTint, AppTokens.amberInk),
            ],
          ),
          const SizedBox(height: 18),
          Text(
            question,
            key: const Key('rule_question'),
            textAlign: TextAlign.center,
            style: const TextStyle(
              fontSize: 26,
              fontWeight: FontWeight.w700,
              height: 1.35,
            ),
          ),
          const SizedBox(height: 14),
          SizedBox(
            width: double.infinity,
            height: 56,
            child: TextButton.icon(
              key: const Key('rule_listen'),
              style: TextButton.styleFrom(
                backgroundColor: AppTokens.greenTint,
                foregroundColor: AppTokens.green,
                shape: const StadiumBorder(),
              ),
              onPressed: () => ref.read(voiceServiceProvider).speak(question),
              icon: const Icon(Icons.volume_up_outlined, size: 26),
              label: Text(
                l10n.rule_listen,
                style: const TextStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: SizedBox(
                  height: 72,
                  child: OutlinedButton.icon(
                    key: const Key('rule_no'),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: AppTokens.ink,
                      backgroundColor: AppTokens.white,
                      side: const BorderSide(
                        color: AppTokens.inputBorder,
                        width: 3,
                      ),
                      shape: const StadiumBorder(),
                    ),
                    onPressed: () {
                      ref.read(ruleLearnControllerProvider).decline(offer);
                      onDone?.call();
                    },
                    icon: const Icon(Icons.close, size: 26),
                    label: Text(
                      l10n.rule_no,
                      style: const TextStyle(
                        fontSize: 22,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: SizedBox(
                  height: 72,
                  child: FilledButton.icon(
                    key: const Key('rule_yes'),
                    style: FilledButton.styleFrom(
                      backgroundColor: AppTokens.green,
                      foregroundColor: AppTokens.white,
                      shape: const StadiumBorder(),
                    ),
                    onPressed: () => _yes(context, ref),
                    icon: const Icon(Icons.check, size: 28),
                    label: Text(
                      l10n.rule_yes,
                      style: const TextStyle(
                        fontSize: 22,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// Shows the D7 question as a sheet. Completes after the person answered.
Future<void> showRuleLearnSheet(BuildContext context, RuleOffer offer) {
  return showModalBottomSheet<void>(
    context: context,
    backgroundColor: AppTokens.bg,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (ctx) => SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
        child: RuleLearnCard(
          offer: offer,
          onDone: () => Navigator.of(ctx).maybePop(),
        ),
      ),
    ),
  );
}
