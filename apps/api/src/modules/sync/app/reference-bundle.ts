import { createHash } from "node:crypto";
import type { ReferenceBundle } from "@amar-poribar/shared";
import { currentDhakaMonth } from "../../ledger/index.js";
import type { FamiliesFacade } from "../../families/index.js";
import type { LedgerFacade } from "../../ledger/index.js";
import type { Facades } from "../../../platform/module.js";

type BillingPort = Pick<NonNullable<Facades["billing"]>, "entitlements">;
type BudgetingPort = Pick<NonNullable<Facades["budgeting"]>, "getBudgetStatus">;
type IdentityPort = Pick<NonNullable<Facades["identity"]>, "getPolicyVersion">;

export interface ReferenceDeps {
  identity: IdentityPort;
  families: FamiliesFacade;
  billing: BillingPort;
  ledger: LedgerFacade;
  budgeting: BudgetingPort;
  clock: () => Date;
}

/** JSON with object keys sorted, so equal data always serialises to the same bytes. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v === undefined ? null : v)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

/** Weak ETag: `W/"` + first 32 hex chars of sha256 over the payload (without `serverTime`) + `"`. */
export function computeEtag(payload: unknown): string {
  const digest = createHash("sha256").update(stableStringify(payload)).digest("hex").slice(0, 32);
  return `W/"${digest}"`;
}

/** Everything the offline screens need in one response (FR-SYNC-08). Composed only from module facades. */
export async function buildReferenceBundle(
  deps: ReferenceDeps,
  familyId: string,
  userId: string,
): Promise<ReferenceBundle> {
  const { role } = await deps.families.requireRole(familyId, userId, "member");
  const now = deps.clock();
  const month = currentDhakaMonth(now);
  const [categories, accounts, budgets, names, roles, ent] = await Promise.all([
    deps.ledger.listCategories(familyId, { includeHidden: true }),
    deps.ledger.listAccountsWithBalance(familyId, { userId, role }, { includeArchived: true }),
    deps.budgeting.getBudgetStatus(familyId, { userId }, month),
    deps.families.listMemberDisplayNames(familyId, userId),
    deps.families.getMemberRoles(familyId),
    deps.billing.entitlements(familyId),
  ]);
  const members = [...roles.entries()]
    .map(([id, r]) => ({ userId: id, displayName: names.get(id) ?? "", role: r }))
    .sort((a, b) => (a.userId < b.userId ? -1 : 1));
  const payload = {
    categories: [...categories].sort((a, b) => (a.id < b.id ? -1 : 1)),
    accounts: [...accounts].sort((a, b) => (a.id < b.id ? -1 : 1)),
    budgets: { month: budgets.month, items: budgets.budgets },
    members,
    entitlements: { memberLimit: ent.membersMax, aiQuotaMonth: ent.aiEntriesMonth, features: ent.features },
    policy: { version: deps.identity.getPolicyVersion() },
  };
  // Normalise through JSON so dates and undefined hash exactly as they are sent.
  const wire = JSON.parse(JSON.stringify(payload)) as typeof payload;
  return { etag: computeEtag(wire), serverTime: now.toISOString(), ...wire } as unknown as ReferenceBundle;
}
