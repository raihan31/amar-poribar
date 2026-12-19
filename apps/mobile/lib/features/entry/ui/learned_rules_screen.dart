import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/l10n/l10n_x.dart';
import '../../../core/theme/tokens.dart';
import '../../home/state/home_providers.dart';
import '../data/merchant_rule_repository.dart';
import '../domain/rule_candidate.dart';
import 'rule_learn_sheet.dart';

/// D7 · what the app remembered (route `/rule-learn`). Board: RuleLearn.dc.html. Lists the family's
/// merchant rules with delete. Opened with an [offer], it also shows the question on top.
class LearnedRulesScreen extends ConsumerStatefulWidget {
  const LearnedRulesScreen({super.key, this.offer});

  final RuleOffer? offer;

  @override
  ConsumerState<LearnedRulesScreen> createState() => _LearnedRulesState();
}

class _LearnedRulesState extends ConsumerState<LearnedRulesScreen> {
  RuleOffer? _offer;

  @override
  void initState() {
    super.initState();
    _offer = widget.offer;
  }

  Future<void> _delete(MerchantRule r) async {
    try {
      await ref.read(merchantRuleRepositoryProvider).delete(r.id);
      ref.invalidate(merchantRulesProvider);
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(context.l10n.rule_failed)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final rules = ref.watch(merchantRulesProvider);
    final names = ref.watch(categoryNamesProvider).valueOrNull ?? const {};
    return Scaffold(
      backgroundColor: AppTokens.bg,
      appBar: AppBar(
        backgroundColor: AppTokens.bg,
        title: Text(l10n.rule_title),
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 24),
        children: [
          if (_offer != null) ...[
            RuleLearnCard(
              offer: _offer!,
              onDone: () => setState(() {
                _offer = null;
                ref.invalidate(merchantRulesProvider);
              }),
            ),
            const SizedBox(height: 22),
          ],
          Text(
            l10n.rule_title,
            style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 8),
          rules.when(
            loading: () => const Center(child: CircularProgressIndicator()),
            error: (_, __) => Text(l10n.rule_failed),
            data: (list) => list.isEmpty
                ? Padding(
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    child: Text(
                      l10n.rule_empty,
                      key: const Key('rule_empty'),
                      style: const TextStyle(
                        fontSize: 16,
                        color: AppTokens.muted,
                      ),
                    ),
                  )
                : Column(
                    children: [
                      for (final r in list)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 8),
                          child: _RuleRow(
                            rule: r,
                            category: names[r.categoryId] ?? '',
                            onDelete: () => _delete(r),
                          ),
                        ),
                    ],
                  ),
          ),
          const SizedBox(height: 12),
          Text(
            l10n.rule_note,
            style: const TextStyle(fontSize: 14, color: AppTokens.muted),
          ),
        ],
      ),
    );
  }
}

class _RuleRow extends StatelessWidget {
  const _RuleRow({
    required this.rule,
    required this.category,
    required this.onDelete,
  });

  final MerchantRule rule;
  final String category;
  final VoidCallback onDelete;

  @override
  Widget build(BuildContext context) {
    return Container(
      key: Key('rule_${rule.id}'),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: AppTokens.white,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: AppTokens.border),
      ),
      child: Row(
        children: [
          Expanded(
            child: Text.rich(
              TextSpan(
                text: '"${rule.pattern}" ',
                style: const TextStyle(
                  fontSize: 17,
                  fontWeight: FontWeight.w600,
                ),
                children: [
                  TextSpan(
                    text: '→ $category',
                    style: const TextStyle(
                      color: AppTokens.muted,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                ],
              ),
            ),
          ),
          SizedBox(
            width: 48,
            height: 48,
            child: IconButton(
              key: Key('rule_delete_${rule.id}'),
              tooltip: context.l10n.rule_delete,
              style: IconButton.styleFrom(
                backgroundColor: AppTokens.dangerTint,
                foregroundColor: AppTokens.dangerInk,
              ),
              onPressed: onDelete,
              icon: const Icon(Icons.delete_outline, size: 24),
            ),
          ),
        ],
      ),
    );
  }
}
