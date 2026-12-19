export const MIN_PATTERN_LENGTH = 3;
export const MAX_PATTERN_LENGTH = 60;
export const MAX_RULES_PER_FAMILY = 200;

/**
 * Lowercase (Latin), NFC, digits and punctuation become spaces, whitespace collapsed, at most 60 characters.
 * Letters and combining marks of any script (Bangla included) are kept.
 */
export function normalizeMerchant(text: string): string {
  const cleaned = text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
  return cleaned.slice(0, MAX_PATTERN_LENGTH).trim();
}

export const isValidPattern = (normalized: string) => [...normalized].length >= MIN_PATTERN_LENGTH;

/** True when `pattern` occurs in `text` on whole-token boundaries. Both must already be normalised. */
export function matchesAtTokens(text: string, pattern: string): boolean {
  return pattern.length > 0 && ` ${text} `.includes(` ${pattern} `);
}

export type RuleLike = { pattern: string; createdAt: Date };

/** Longest pattern wins, then the newest rule. */
export function pickRule<T extends RuleLike>(rules: readonly T[], normalizedText: string): T | null {
  let best: T | null = null;
  for (const r of rules) {
    if (!matchesAtTokens(normalizedText, r.pattern)) continue;
    if (
      !best ||
      r.pattern.length > best.pattern.length ||
      (r.pattern.length === best.pattern.length && r.createdAt > best.createdAt)
    ) {
      best = r;
    }
  }
  return best;
}
