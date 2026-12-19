import { HttpError } from "../../../platform/errors.js";
import {
  isValidPattern,
  MAX_RULES_PER_FAMILY,
  normalizeMerchant,
  pickRule,
  MIN_PATTERN_LENGTH,
} from "../domain/merchant.js";
import { isUniqueViolation } from "../infra/pg-errors.js";
import { merchantRepo, type MerchantRule, type MerchantRuleRow } from "../infra/merchant.repo.js";
import type { LedgerDeps } from "./deps.js";
import { assertRefs } from "./queries.js";

export type MerchantRuleDto = {
  id: string;
  pattern: string;
  categoryId: string;
  categoryKey: string;
  categoryNameBn: string;
  categoryNameEn: string;
  createdBy: string;
  createdAt: Date;
  hits: number;
  lastHitAt: Date | null;
};

const toDto = (r: MerchantRuleRow): MerchantRuleDto => ({
  id: r.id,
  pattern: r.pattern,
  categoryId: r.categoryId,
  categoryKey: r.categoryKey,
  categoryNameBn: r.categoryNameBn,
  categoryNameEn: r.categoryNameEn,
  createdBy: r.createdBy,
  createdAt: r.createdAt,
  hits: r.hits,
  lastHitAt: r.lastHitAt,
});

export async function listMerchantRules(deps: LedgerDeps, familyId: string): Promise<MerchantRuleDto[]> {
  return (await merchantRepo.list(deps.db, familyId)).map(toDto);
}

export async function upsertMerchantRule(
  deps: LedgerDeps,
  a: { familyId: string; userId: string; pattern: string; categoryId: string },
): Promise<MerchantRuleDto> {
  const pattern = normalizeMerchant(a.pattern);
  if (!isValidPattern(pattern)) {
    throw new HttpError(400, "invalid_pattern", `Pattern needs at least ${MIN_PATTERN_LENGTH} letters`);
  }
  await assertRefs(deps.db, a.familyId, { categoryId: a.categoryId });
  const existing = await merchantRepo.find(deps.db, a.familyId, pattern);
  if (!existing && (await merchantRepo.count(deps.db, a.familyId)) >= MAX_RULES_PER_FAMILY) {
    throw new HttpError(409, "rule_limit", `A family can have at most ${MAX_RULES_PER_FAMILY} rules`);
  }
  let row: MerchantRule;
  try {
    row = await merchantRepo.upsert(deps.db, {
      familyId: a.familyId,
      pattern,
      categoryId: a.categoryId,
      createdBy: a.userId,
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new HttpError(409, "conflict", "Try again");
    throw e;
  }
  const list = await merchantRepo.list(deps.db, a.familyId);
  return toDto(list.find((r) => r.id === row.id)!);
}

export async function deleteMerchantRule(
  deps: LedgerDeps,
  a: { familyId: string; userId: string; role: Parameters<LedgerDeps["families"]["canEditAll"]>[0]; ruleId: string },
): Promise<void> {
  const rule = /^[0-9a-f-]{36}$/i.test(a.ruleId)
    ? await merchantRepo.findById(deps.db, a.familyId, a.ruleId)
    : undefined;
  if (!rule) throw new HttpError(404, "not_found", "Rule not found");
  if (rule.createdBy !== a.userId && !deps.families.canEditAll(a.role)) {
    throw new HttpError(403, "forbidden", "You can only delete your own rules");
  }
  await merchantRepo.remove(deps.db, a.familyId, rule.id);
}

export type MerchantMatch = { ruleId: string; categoryId: string; categoryKey: string; pattern: string };

/** Longest matching pattern at token boundaries, newest on a tie. A match counts a hit without blocking the caller. */
export async function matchMerchantRule(
  deps: Pick<LedgerDeps, "db" | "clock">,
  familyId: string,
  text: string,
): Promise<MerchantMatch | null> {
  const normalized = normalizeMerchant(text);
  if (!normalized) return null;
  const rules = await merchantRepo.list(deps.db, familyId);
  const hit = pickRule(rules, normalized);
  if (!hit) return null;
  void merchantRepo.recordHit(deps.db, hit.id, deps.clock()).catch(() => undefined);
  return { ruleId: hit.id, categoryId: hit.categoryId, categoryKey: hit.categoryKey, pattern: hit.pattern };
}
