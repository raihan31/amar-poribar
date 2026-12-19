import '../../../domain/models/api/draft.dart';

/// A merchant and the category the person chose for it, offered as a rule (FR-AI-07).
class RuleOffer {
  const RuleOffer({
    required this.pattern,
    required this.merchant,
    required this.categoryKey,
    required this.fromKey,
  });

  /// Lowercase text the server matches against.
  final String pattern;

  /// The merchant as the person would read it.
  final String merchant;
  final String categoryKey;

  /// The category the app had suggested before the change.
  final String? fromKey;

  /// One question per merchant and category, per session.
  String get pairKey => '$pattern|$categoryKey';
}

final RegExp _letters = RegExp(r'[\p{L}\p{M}]', unicode: true);

int _letterCount(String s) => _letters.allMatches(s).length;

/// The recognisable merchant of [d]: the counterparty, else the first word of the note, when it
/// has at least three letters. Null when there is none.
String? merchantOf(TransactionDraft d) {
  final cp = d.counterparty?.trim();
  if (cp != null && _letterCount(cp) >= 3) return cp;
  final words = d.note.trim().split(RegExp(r'\s+'));
  final first = words.isEmpty ? '' : words.first;
  return _letterCount(first) >= 3 ? first : null;
}

String normalisePattern(String merchant) => merchant.trim().toLowerCase();

/// A rule offer after [saved] was saved with a category other than [suggestedKey]. Null when the
/// category was not changed or there is no merchant.
RuleOffer? ruleOfferFor(TransactionDraft saved, String? suggestedKey) {
  final key = saved.categoryKey;
  if (key == null || suggestedKey == null || key == suggestedKey) return null;
  if (saved.type == 'transfer') return null;
  final merchant = merchantOf(saved);
  if (merchant == null) return null;
  return RuleOffer(
    pattern: normalisePattern(merchant),
    merchant: merchant,
    categoryKey: key,
    fromKey: suggestedKey,
  );
}
