import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../presentation/providers/providers.dart';
import '../data/merchant_rule_repository.dart';
import '../domain/rule_candidate.dart';

/// Decides when to ask "remember this merchant?" and creates the rule (FR-AI-07, AC-35).
/// "না" is remembered for the session: the same merchant and category are never asked again.
class RuleLearnController {
  RuleLearnController(this._ref);

  final Ref _ref;
  final Set<String> _answered = {};

  /// Null when [offer] was already answered in this session.
  RuleOffer? unanswered(RuleOffer? offer) =>
      offer == null || _answered.contains(offer.pairKey) ? null : offer;

  void decline(RuleOffer offer) => _answered.add(offer.pairKey);

  /// Creates the rule once. Returns false when it could not be sent now (it is queued).
  Future<bool> accept(RuleOffer offer) async {
    if (!_answered.add(offer.pairKey)) return true;
    final id =
        await _ref.read(localStoreProvider).categoryIdForKey(offer.categoryKey);
    if (id == null) return false;
    return _ref
        .read(merchantRuleRepositoryProvider)
        .create(pattern: offer.pattern, categoryId: id);
  }
}

final ruleLearnControllerProvider = Provider<RuleLearnController>(
  RuleLearnController.new,
);
